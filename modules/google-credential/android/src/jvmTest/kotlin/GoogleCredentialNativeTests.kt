// Off-device JVM tests for the Credential Manager module's nonce handling.
// Run: scripts/native-auth-tests.sh
import expo.modules.googlecredential.NonceFactory

private var passed = 0
private val failures = mutableListOf<String>()
private fun check(name: String, cond: Boolean, detail: () -> String = { "" }) {
  if (cond) passed++ else failures.add("$name ${detail()}")
}

fun main() {
  val n = NonceFactory.create()
  check("raw nonce: 64 lowercase hex chars (256 bits)", Regex("^[0-9a-f]{64}$").matches(n.raw)) { n.raw }
  check("hashed nonce: 64 lowercase hex chars", Regex("^[0-9a-f]{64}$").matches(n.hashed)) { n.hashed }
  check("hashed = sha256(raw)", n.hashed == NonceFactory.sha256Hex(n.raw))
  check("raw != hashed", n.raw != n.hashed)
  // Known answer: SHA-256("abc"), lowercase hex, exactly what Supabase computes
  check("SHA-256 known answer",
    NonceFactory.sha256Hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  val many = (1..2000).map { NonceFactory.create().raw }.toSet()
  check("fresh nonce per attempt (2000 unique)", many.size == 2000) { "${many.size}" }

  println("native auth tests: $passed checks passed, ${failures.size} failed")
  failures.forEach { println("FAIL $it") }
  if (failures.isNotEmpty()) kotlin.system.exitProcess(1)
}
