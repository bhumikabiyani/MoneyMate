// Off-device JVM tests for the expense-inbox storage and capture policy.
// Run: scripts/native-inbox-tests.sh   (compiles with the Kotlin compiler shipped
// with Gradle and runs on a local JDK; no Android device or emulator needed).
// All notification texts are synthetic.
import expo.modules.expenseinbox.InboxCapturePolicy
import expo.modules.expenseinbox.InboxEvent
import expo.modules.expenseinbox.InboxEventLog
import expo.modules.expenseinbox.CaptureGrant
import expo.modules.expenseinbox.OwnedInboxStore
import expo.modules.expenseinbox.OwnerStore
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
    // Every JavaScript \s character collapses (Android-safe class, no (?U) flag)
    val jsSpaces = "\u0009\u000B\u000C\u00A0\u1680\u2000\u2005\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF"
    check("all JS whitespace collapsed", InboxCapturePolicy.haystack("A${jsSpaces}B", null) == "A B") { InboxCapturePolicy.haystack("A${jsSpaces}B", null) }
    check("zero-width space is not whitespace (as in JS)", InboxCapturePolicy.haystack("A\u200BB", null) == "A\u200BB")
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

  // ---------------- per-account isolation (issue #8) ----------------
  val ALICE = "00000000-0000-4000-8000-00000000000a"
  val BOB = "00000000-0000-4000-8000-00000000000b"
  class MemOwner(var value: CaptureGrant? = null) : OwnerStore {
    var failWrite = false
    var throwOnConsentWrite = false
    private val consent = mutableSetOf<String>()
    override fun hasConsent(owner: String) = owner in consent
    override fun setConsent(owner: String, allowed: Boolean): Boolean {
      if (throwOnConsentWrite) throw java.io.IOException("Consent write failed")
      if (failWrite) return false
      if (allowed) consent.add(owner) else consent.remove(owner)
      return true
    }
    override fun get() = value
    override fun set(grant: CaptureGrant?): Boolean {
      if (failWrite) return false
      value = grant
      return true
    }
  }
  var now = 1_800_000_000_000L
  val clock = { now }
  val DAY = 24L * 60 * 60 * 1000
  fun inboxStore(dir: File, owners: OwnerStore, access: () -> Boolean = { true }) =
    OwnedInboxStore(dir, owners, clock, access)
  fun OwnedInboxStore.signIn(owner: String) {
    setCaptureOwner(owner); renewLease(owner, now + 7 * DAY); setConsent(owner, true)
  }

  test("no capture without an owner (signed out)") {
    val store = inboxStore(tempDir(), MemOwner())
    check("dropped while signed out", !store.capture { ev(1) })
    store.signIn(ALICE)
    check("nothing from before sign-in reaches alice", store.beginDrain(ALICE).events.isEmpty())
  }

  test("app-wide Android access never grants consent to a new account") {
    val dir = tempDir()
    val owners = MemOwner()
    var androidAccess = true
    val store = inboxStore(dir, owners) { androidAccess }
    store.signIn(ALICE)
    check("alice consent allows capture", store.capture { ev(1) })
    store.setCaptureOwner(BOB)
    store.renewLease(BOB, now + DAY)
    var read = false
    check("inherited grant does not read content", !store.capture { read = true; ev(2) } && !read)
    check("stale consent request for alice refused", !store.setConsent(ALICE, true))
    androidAccess = false
    check("consent without Android grant refused", !store.setConsent(BOB, true))
    androidAccess = true
    check("bob can explicitly consent", store.setConsent(BOB, true))
    check("consent survives process restart", inboxStore(dir, owners).capture { ev(3) })
    androidAccess = false
    check("Android revocation stops content reads", !store.capture { read = true; ev(4) } && !read)
    androidAccess = true
    check("explicit revocation persists", store.setConsent(BOB, false))
    check("restart honors revoked consent", !inboxStore(dir, owners).capture { ev(5) })
  }

  for (throws in listOf(false, true)) {
    test("revocation survives a listener restart after preference ${if (throws) "exception" else "failure"}") {
      val dir = tempDir()
      val owners = MemOwner()
      val store = inboxStore(dir, owners)
      store.signIn(BOB)
      store.signIn(ALICE)
      check("capture works before opt-out", store.capture { ev(1) })
      owners.failWrite = !throws
      owners.throwOnConsentWrite = throws
      val result = runCatching { store.setConsent(ALICE, false) }
      check("failed write is reported", if (throws) result.exceptionOrNull() is java.io.IOException else result.getOrThrow() == false)
      check("old consent and valid lease are still persisted", owners.hasConsent(ALICE) && (owners.get()?.untilMs ?: 0L) > now)
      var read = false
      check("current listener does not read content", !store.capture { read = true; ev(2) } && !read)
      val restarted = inboxStore(dir, owners)
      check("listener restarted before JS does not read content", !restarted.capture { read = true; ev(3) } && !read)

      owners.failWrite = false
      owners.throwOnConsentWrite = false
      check("retry durably clears consent", restarted.setConsent(ALICE, false) && !owners.hasConsent(ALICE))
      check("restart after retry still drops captures", !inboxStore(dir, owners).capture { ev(4) })
      restarted.setCaptureOwner(BOB)
      restarted.renewLease(BOB, now + DAY)
      check("opt-out does not revoke another account", restarted.capture { ev(5) })
      restarted.signIn(ALICE)
      check("fresh Allow removes the denial for that account", inboxStore(dir, owners).capture { ev(6) })
    }
  }

  test("failed durable clear stops this process and can be retried") {
    val owners = MemOwner()
    val dir = tempDir()
    val store = inboxStore(dir, owners)
    store.signIn(ALICE)
    owners.failWrite = true
    check("clear failure reported", !store.setCaptureOwner(null))
    check("current process drops captures", !store.capture { ev(1) })
    check("old grant remains on disk", owners.value?.owner == ALICE)
    owners.failWrite = false
    val restarted = inboxStore(dir, owners)
    check("retry clears the grant durably", restarted.setCaptureOwner(null))
    check("restart after retry drops captures", !inboxStore(dir, owners).capture { ev(2) })
  }

  test("each account drains only its own events") {
    val owners = MemOwner()
    val store = inboxStore(tempDir(), owners)
    store.signIn(ALICE)
    store.capture { ev(1) }; store.capture { ev(2) }
    store.setCaptureOwner(null)                       // alice signs out
    check("signed-out capture dropped", !store.capture { ev(3) })
    store.signIn(BOB)                                 // bob signs in
    store.capture { ev(4) }
    val bob = store.beginDrain(BOB)
    check("bob sees only his event", bob.events.map { it.key } == listOf("k4")) { "${bob.events}" }
    check("bob cannot drain alice's queue", store.beginDrain(ALICE).events.isEmpty())
    check("bob cannot ack alice's batch", !store.ack(ALICE, "anything"))
    check("alice's events kept", store.pendingCount(ALICE) == 2)
    store.ack(BOB, bob.batchId!!)
    store.setCaptureOwner(null); store.signIn(ALICE)            // alice back
    check("alice gets exactly her events", store.beginDrain(ALICE).events.map { it.key } == listOf("k1", "k2"))
  }

  test("owner survives a process restart; invalid owners are refused") {
    val dir = tempDir()
    val owners = MemOwner()
    inboxStore(dir, owners).signIn(ALICE)
    val restarted = inboxStore(dir, owners)       // listener started without JS
    check("restored owner", restarted.captureOwner() == ALICE)
    check("captures for restored owner", restarted.capture { ev(5) })
    for (bad in listOf("../x", "a/b", "..", "", "short", "a".repeat(65), "x.y.z.w.v")) {
      check("refused owner '$bad'", !restarted.setCaptureOwner(bad))
    }
    check("owner unchanged after refusals", restarted.captureOwner() == ALICE)
    check("corrupt persisted owner ignored", inboxStore(dir, MemOwner(CaptureGrant("../../etc", Long.MAX_VALUE))).captureOwner() == null)
  }

  test("the device-wide queue of earlier versions is quarantined") {
    val dir = tempDir()
    val legacyLog = InboxEventLog(dir)               // files/inbox_events.ndjson (pre-account)
    legacyLog.append(ev(10)); legacyLog.append(ev(11))
    File(dir, InboxEventLog.LEGACY_FILE).writeText("""[{"key":"old","packageName":"com.phonepe.app","title":"t","text":"Paid ₹1","postTime":1}]""")
    val before = dir.listFiles()!!.filter { it.isFile }.associate { it.name to it.readText() }
    val store = inboxStore(dir, MemOwner())
    store.signIn(ALICE)
    store.capture { ev(12) }
    val drained = store.beginDrain(ALICE)
    check("legacy events never drained", drained.events.map { it.key } == listOf("k12")) { "${drained.events}" }
    store.ack(ALICE, drained.batchId!!)
    val after = dir.listFiles()!!.filter { it.isFile }.associate { it.name to it.readText() }
    check("legacy files untouched (not moved, migrated or deleted)", before == after) { "$before vs $after" }
  }

  test("after clearing the owner, no in-flight capture lands in the old queue") {
    val store = inboxStore(tempDir(), MemOwner())
    store.signIn(ALICE)
    val start = CountDownLatch(1)
    val captured = AtomicInteger(0)
    val writers = (1..4).map { t ->
      thread {
        start.await()
        for (i in 0 until 50) if (store.capture { ev(t * 1000 + i) }) captured.incrementAndGet()
      }
    }
    start.countDown()
    Thread.sleep(5)
    store.setCaptureOwner(null)
    val atSignOut = store.pendingCount(ALICE)
    writers.forEach { it.join() }
    check("nothing added to alice after sign-out returned", store.pendingCount(ALICE) == atSignOut) { "${store.pendingCount(ALICE)} vs $atSignOut" }
    check("every accepted capture is in alice's queue", captured.get() == atSignOut) { "${captured.get()} vs $atSignOut" }
  }

  test("two-phase semantics per account survive a crash between drain and ack") {
    val dir = tempDir()
    val owners = MemOwner()
    val store = inboxStore(dir, owners)
    store.signIn(ALICE)
    store.capture { ev(20) }
    val first = store.beginDrain(ALICE)
    val again = inboxStore(dir, owners).beginDrain(ALICE)   // app killed before ack
    check("same batch re-delivered", again.batchId == first.batchId && again.events.size == 1)
  }

  test("capture needs a confirmed lease; it expires on its own") {
    val store = inboxStore(tempDir(), MemOwner())
    store.setCaptureOwner(ALICE)
    check("bound but not confirmed: no capture", !store.capture { ev(30) } && store.captureOwner() == null)
    check("bound owner reported", store.boundOwner() == ALICE)
    check("consent recorded", store.setConsent(ALICE, true))
    check("lease renewed", store.renewLease(ALICE, now + 7 * DAY))
    check("captures while the lease is valid", store.capture { ev(31) })
    now += 7 * DAY + 1                                  // app not opened for a week
    check("no capture after the lease ran out", !store.capture { ev(32) } && store.captureOwner() == null)
    check("already captured events can still be drained", store.beginDrain(ALICE).events.map { it.key } == listOf("k31"))
    check("renewal resumes capture", store.renewLease(ALICE, now + DAY) && store.capture { ev(33) })
  }

  test("lease rules: owner must match, deadline in the future, capped at 30 days") {
    val owners = MemOwner()
    val store = inboxStore(tempDir(), owners)
    store.signIn(ALICE)
    check("other account cannot renew", !store.renewLease(BOB, now + DAY))
    check("past deadline refused", !store.renewLease(ALICE, now - 1))
    store.renewLease(ALICE, Long.MAX_VALUE)
    check("capped at 30 days", owners.value!!.untilMs == now + OwnedInboxStore.MAX_LEASE_MS) { "${owners.value}" }
    store.setCaptureOwner(ALICE)
    check("re-binding the same account keeps its lease", store.captureOwner() == ALICE)
    store.setCaptureOwner(BOB)
    check("a different account starts without a lease", store.captureOwner() == null && store.boundOwner() == BOB)
    check("grant saved without a lease (earlier builds) authorises nothing",
      inboxStore(tempDir(), MemOwner(CaptureGrant(ALICE, 0L))).captureOwner() == null)
  }

  test("a process started without JS honours the persisted lease, then stops") {
    val dir = tempDir()
    val owners = MemOwner()
    inboxStore(dir, owners).signIn(ALICE)
    now += 3 * DAY
    val listenerOnly = inboxStore(dir, owners)   // app closed; listener running
    check("still within the lease", listenerOnly.capture { ev(40) })
    now += 5 * DAY
    check("lease over: dropped", !listenerOnly.capture { ev(41) })
    check("only the in-lease event kept", listenerOnly.pendingCount(ALICE) == 1)
  }

  test("status reports the bound account and whether capture is on, off or paused") {
    var access = true
    val store = inboxStore(tempDir(), MemOwner()) { access }
    check("signed out has no status", store.status() == null)
    store.setCaptureOwner(ALICE)
    check("no consent is off", store.status()?.let { it.owner == ALICE && it.state == "off" } == true)
    store.setConsent(ALICE, true)
    check("no lease is paused", store.status()?.state == "paused")
    store.renewLease(ALICE, now + 1_000)
    check("consent and lease is on", store.status()?.state == "on")
    access = false
    check("no Android access is off", store.status()?.state == "off")
    access = true
    now += 1_000
    check("expired lease is paused", store.status()?.state == "paused")
    store.setCaptureOwner(null)
    check("sign-out clears the status", store.status() == null)
  }

  test("forgetOwner deletes a deleted account's queue and consent, never the bound account's or another's") {
    val dir = tempDir()
    val owners = MemOwner()
    val store = OwnedInboxStore(dir, owners, clock) { true }
    store.signIn(ALICE)
    store.capture { ev(70) }
    check("alice has a queued event", store.pendingCount(ALICE) == 1)
    check("refused while alice is bound", !store.forgetOwner(ALICE))
    check("nothing removed while bound", store.pendingCount(ALICE) == 1 && owners.hasConsent(ALICE))
    store.setCaptureOwner(null)                                   // sign-out first
    store.signIn(BOB)
    store.capture { ev(71) }
    store.setCaptureOwner(null)
    check("forget alice after sign-out", store.forgetOwner(ALICE))
    check("alice queue directory gone", !File(File(dir, OwnedInboxStore.OWNED_DIR), ALICE).exists())
    check("alice consent gone", !owners.hasConsent(ALICE))
    check("bob untouched", store.pendingCount(BOB) == 1 && owners.hasConsent(BOB))
    check("forgetting again is a no-op success", store.forgetOwner(ALICE))
    check("invalid owner refused", !store.forgetOwner("../x"))
    store.signIn(ALICE)                                           // the same id signing in later starts empty
    check("a later binding of that id starts with no events", store.beginDrain(ALICE).events.isEmpty())
  }

  println("native inbox tests: $passed checks passed, ${failures.size} failed")
  failures.forEach { println("FAIL $it") }
  if (failures.isNotEmpty()) kotlin.system.exitProcess(1)
}
