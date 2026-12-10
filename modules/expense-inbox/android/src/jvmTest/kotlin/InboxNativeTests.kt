// Off-device JVM tests for the expense-inbox storage and capture policy.
// Run: scripts/native-inbox-tests.sh   (compiles with the Kotlin compiler shipped
// with Gradle and runs on a local JDK; no Android device or emulator needed).
// All notification texts are synthetic.
import expo.modules.expenseinbox.InboxCapturePolicy
import expo.modules.expenseinbox.InboxEvent
import expo.modules.expenseinbox.InboxEventLog
import expo.modules.expenseinbox.RecentSignatures
import java.io.File
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private var passed = 0
private val failures = mutableListOf<String>()

private fun check(name: String, cond: Boolean, detail: () -> String = { "" }) {
  if (cond) passed++ else failures.add("$name ${detail()}")
}

private fun tempDir(): File = Files.createTempDirectory("inbox-test").toFile()
private fun ev(i: Int, pkg: String = "com.phonepe.app", text: String = "Paid ₹$i to SHOP $i") =
  InboxEvent(key = "k$i", packageName = pkg, title = "Payment", text = text, postTime = 1_000_000L + i)

private fun test(name: String, body: () -> Unit) {
  try { body() } catch (t: Throwable) { failures.add("$name threw ${t::class.simpleName}: ${t.message}") }
}

fun main() {
  // ---------------- storage ----------------
  test("append + two-phase drain") {
    val log = InboxEventLog(tempDir())
    (1..3).forEach { log.append(ev(it)) }
    val b = log.beginDrain()
    check("drain returns all", b.events.map { it.key } == listOf("k1", "k2", "k3")) { "${b.events}" }
    check("batch has id", b.batchId != null)
    check("ack succeeds", log.ack(b.batchId!!))
    check("queue empty after ack", log.beginDrain().events.isEmpty())
  }

  test("un-acked batch is redelivered (app killed before persisting)") {
    val dir = tempDir()
    val log = InboxEventLog(dir)
    log.append(ev(1)); log.append(ev(2))
    val first = log.beginDrain()
    log.append(ev(3)) // arrives while JS is processing
    val restarted = InboxEventLog(dir) // new process, same files
    val again = restarted.beginDrain()
    check("same batch id after restart", again.batchId == first.batchId)
    check("same events after restart", again.events.map { it.key } == listOf("k1", "k2"))
    check("ack", restarted.ack(again.batchId!!))
    val next = restarted.beginDrain()
    check("newer event delivered in the next batch", next.events.map { it.key } == listOf("k3"))
    check("new batch id differs", next.batchId != first.batchId)
  }

  test("stale or repeated ack never deletes another batch") {
    val log = InboxEventLog(tempDir())
    log.append(ev(1))
    val a = log.beginDrain()
    check("ack a", log.ack(a.batchId!!))
    check("second ack of a is a no-op", !log.ack(a.batchId!!))
    log.append(ev(2))
    val b = log.beginDrain()
    check("stale ack of a does not delete b", !log.ack(a.batchId!!))
    check("b still pending", log.beginDrain().events.map { it.key } == listOf("k2"))
    check("bogus id rejected", !log.ack("not-a-batch"))
  }

  test("torn (partially written) last record is isolated") {
    val dir = tempDir()
    val log = InboxEventLog(dir)
    log.append(ev(1))
    File(dir, InboxEventLog.ACTIVE_FILE).appendText("{\"key\":\"torn\",\"packageName\":\"com.ph") // crash mid-write
    log.append(ev(2))
    val keys = log.beginDrain().events.map { it.key }
    check("valid records survive a torn one", keys == listOf("k1", "k2")) { "$keys" }
  }

  test("malformed lines are skipped") {
    val dir = tempDir()
    File(dir, InboxEventLog.ACTIVE_FILE).writeText(
      "not json\n{\"key\":\"ok\",\"packageName\":\"com.phonepe.app\",\"title\":null,\"text\":\"Paid ₹5\",\"postTime\":1}\n" +
        "{\"key\":\"nopkg\",\"title\":\"x\"}\n\n[1,2]\n"
    )
    val keys = InboxEventLog(dir).beginDrain().events.map { it.key }
    check("only the valid record", keys == listOf("ok")) { "$keys" }
  }

  test("legacy JSON queue is migrated, kept in order, and removed") {
    val dir = tempDir()
    File(dir, InboxEventLog.LEGACY_FILE).writeText(
      "[{\"key\":\"old1\",\"packageName\":\"com.phonepe.app\",\"title\":\"t\",\"text\":\"Paid ₹1\",\"postTime\":1}," +
        "{\"key\":\"old2\",\"packageName\":\"com.google.android.gm\",\"title\":null,\"text\":\"INR 2 spent\",\"postTime\":2}]"
    )
    val log = InboxEventLog(dir)
    log.append(ev(3))
    check("legacy file removed", !File(dir, InboxEventLog.LEGACY_FILE).exists())
    val keys = log.beginDrain().events.map { it.key }
    check("legacy events first, then new", keys == listOf("old1", "old2", "k3")) { "$keys" }
  }

  test("legacy migration is idempotent if the app died before deleting the legacy file") {
    val dir = tempDir()
    val legacyJson = "[{\"key\":\"old1\",\"packageName\":\"com.phonepe.app\",\"title\":\"t\",\"text\":\"Paid ₹1\",\"postTime\":1}]"
    File(dir, InboxEventLog.LEGACY_FILE).writeText(legacyJson)
    InboxEventLog(dir).pendingCount() // migrates
    File(dir, InboxEventLog.LEGACY_FILE).writeText(legacyJson) // simulate: rename done, delete lost
    File(dir, InboxEventLog.TMP_FILE).writeText("{garbage") // and a leftover temp file
    val log = InboxEventLog(dir)
    val keys = log.beginDrain().events.map { it.key }
    check("no duplicate after re-migration", keys == listOf("old1")) { "$keys" }
  }

  test("corrupt legacy file does not break the queue") {
    val dir = tempDir()
    File(dir, InboxEventLog.LEGACY_FILE).writeText("[{\"key\":")
    val log = InboxEventLog(dir)
    log.append(ev(1))
    check("corrupt legacy removed", !File(dir, InboxEventLog.LEGACY_FILE).exists())
    check("new events still work", log.beginDrain().events.map { it.key } == listOf("k1"))
  }

  test("size limits: storage bounded by the byte cap, newest kept; fields capped") {
    val dir = tempDir()
    val log = InboxEventLog(dir, maxEvents = 10, maxFileBytes = 2_000, maxFieldChars = 50)
    (1..100).forEach { log.append(ev(it, text = "Paid ₹$it to SHOP " + "x".repeat(100))) }
    val activeBytes = File(dir, InboxEventLog.ACTIVE_FILE).length()
    check("file stays near the byte cap", activeBytes <= 2_000 + 300) { "$activeBytes" }
    val events = log.beginDrain().events
    // After a trim to 10 the log grows again until it passes 2,000 bytes
    check("bounded event count", events.size in 10..(10 + 2_000 / 100)) { "${events.size}" }
    check("newest kept", events.last().key == "k100")
    check("text capped", events.all { (it.text?.length ?: 0) <= 50 })
  }

  test("draining never drops events below the size-based trim threshold") {
    val log = InboxEventLog(tempDir()) // defaults: trim only past 512 KB
    (1..400).forEach { log.append(ev(it)) } // small events: well under 512 KB
    val b = log.beginDrain()
    check("all 400 handed out (not just the newest 250)", b.events.size == 400) { "${b.events.size}" }
    log.ack(b.batchId!!)
  }

  test("legacy migration keeps all newer events") {
    val dir = tempDir()
    val log0 = InboxEventLog(dir)
    (1..300).forEach { log0.append(ev(it)) }
    File(dir, InboxEventLog.LEGACY_FILE).writeText(
      "[" + (1..50).joinToString(",") { "{\"key\":\"old$it\",\"packageName\":\"com.phonepe.app\",\"title\":null,\"text\":\"Paid ₹$it\",\"postTime\":$it}" } + "]"
    )
    val keys = InboxEventLog(dir).beginDrain().events.map { it.key }
    check("50 legacy + 300 newer", keys.size == 350) { "${keys.size}" }
    check("newest kept", keys.last() == "k300")
  }

  test("concurrent appends and drains lose and duplicate nothing") {
    val log = InboxEventLog(tempDir(), maxEvents = 100_000, maxFileBytes = Long.MAX_VALUE)
    val writers = 8
    val perWriter = 150
    val received = ConcurrentHashMap<String, AtomicInteger>()
    val start = CountDownLatch(1)
    val done = AtomicInteger(0)
    val threads = (0 until writers).map { w ->
      thread {
        start.await()
        repeat(perWriter) { i -> log.append(InboxEvent("w$w-$i", "com.phonepe.app", "t", "Paid ₹$i", i.toLong())) }
        done.incrementAndGet()
      }
    }
    val drainer = thread {
      start.await()
      while (true) {
        val finished = done.get() == writers
        val b = log.beginDrain()
        b.events.forEach { received.computeIfAbsent(it.key) { AtomicInteger() }.incrementAndGet() }
        b.batchId?.let { log.ack(it) }
        if (finished && b.events.isEmpty()) break
      }
    }
    start.countDown()
    threads.forEach { it.join() }
    drainer.join()
    check("every event received", received.size == writers * perWriter) { "${received.size}" }
    check("each exactly once", received.values.all { it.get() == 1 })
  }

  // ---------------- capture policy ----------------
  test("successful payments are captured") {
    check("UPI", InboxCapturePolicy.shouldCapture("Payment successful", "Paid ₹450 to RAMESH KUMAR"))
    check("bank SMS", InboxCapturePolicy.shouldCapture("AD-BANKXX", "Rs 1,299.00 debited from a/c XX12 to AMAZON"))
    check("Gmail preview", InboxCapturePolicy.shouldCapture("Card Transaction Alert", "Your card xx2222 was used for INR 839.00 at TEST FOODS"))
    check("no amount -> skipped", !InboxCapturePolicy.shouldCapture("Hello", "Your OTP is 1234"))
    check("empty -> skipped", !InboxCapturePolicy.shouldCapture(null, null))
  }

  test("failed, declined and reversed payments are not stored") {
    for (t in listOf(
      "Payment of ₹500 to SWIGGY failed",
      "Your transaction of Rs 200 was DECLINED",
      "Rs 99 reversed to your account",
      "Reversal of INR 50 processed",
      "Payment of ₹10 cancelled",
      "Transaction of Rs 75 unsuccessful",
    )) check("ignored: $t", !InboxCapturePolicy.shouldCapture("Alert", t))
    // word boundaries: not fooled by substrings
    check("'unfailing' is not 'failed'", InboxCapturePolicy.shouldCapture("x", "Paid ₹5 to UNFAILINGFOODS"))
  }

  test("filter uses the same capped text as the JS parser") {
    val longEmail = "INR 839.00 spent at TEST FOODS. " + "Terms ".repeat(400) + " Transaction failed? Call us."
    check("'failed' beyond the cap does not drop a valid payment", InboxCapturePolicy.shouldCapture("Alert", longEmail))
    check("haystack capped", InboxCapturePolicy.haystack("Alert", longEmail).length == InboxCapturePolicy.MAX_HAYSTACK_CHARS)
    check("NBSP collapsed like JS", InboxCapturePolicy.haystack("A  B", null) == "A B")
  }

  test("duplicate deliveries vs legitimate repeated payments") {
    val r = RecentSignatures(windowMs = 10_000, capacity = 4)
    val s1 = InboxCapturePolicy.signature("com.phonepe.app", "key1", 1000, "Paid", "Paid ₹20 to TEA")
    check("first", r.firstSighting(s1, 0))
    check("re-post within window dropped", !r.firstSighting(s1, 5_000))
    check("seen again after window", r.firstSighting(s1, 15_001))
    // A second, separate ₹20 payment: same text and key, but a new notification timestamp
    val s2 = InboxCapturePolicy.signature("com.phonepe.app", "key1", 2000, "Paid", "Paid ₹20 to TEA")
    check("legit repeated payment kept", r.firstSighting(s2, 15_002))
    // Alternating re-posts A, B, A are still de-duplicated (single-slot memory would fail this)
    val r2 = RecentSignatures(windowMs = 10_000, capacity = 4)
    check("A", r2.firstSighting("A", 0)); check("B", r2.firstSighting("B", 1)); check("A again dropped", !r2.firstSighting("A", 2))
    // Bounded memory
    val r3 = RecentSignatures(windowMs = 10_000, capacity = 2)
    r3.firstSighting("x", 0); r3.firstSighting("y", 1); r3.firstSighting("z", 2)
    check("oldest evicted beyond capacity", r3.firstSighting("x", 3))
  }

  println("native inbox tests: $passed checks passed, ${failures.size} failed")
  failures.forEach { println("FAIL $it") }
  if (failures.isNotEmpty()) kotlin.system.exitProcess(1)
}
