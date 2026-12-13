package expo.modules.googlecredential

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Per-attempt nonce for Sign in with Google + Supabase (plain JVM, unit-tested).
 *
 * - `raw`: 32 bytes from SecureRandom as 64 lowercase hex characters. Sent to
 *   Supabase (`signInWithIdToken({ nonce })`) and nowhere else.
 * - `hashed`: SHA-256 of `raw` as lowercase hex. Given to Google (`setNonce`), so
 *   it is the `nonce` claim of the ID token. Supabase hashes `raw` the same way and
 *   rejects the token unless both match, so a token without the raw value (e.g.
 *   intercepted) cannot be exchanged.
 */
object NonceFactory {
  data class Nonce(val raw: String, val hashed: String)

  private val random = SecureRandom()

  fun create(): Nonce {
    val bytes = ByteArray(32)
    random.nextBytes(bytes)
    val raw = hex(bytes)
    return Nonce(raw, sha256Hex(raw))
  }

  fun sha256Hex(value: String): String =
    hex(MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)))

  private fun hex(bytes: ByteArray): String {
    val out = StringBuilder(bytes.size * 2)
    for (b in bytes) {
      val v = b.toInt() and 0xff
      out.append(HEX[v ushr 4]).append(HEX[v and 0x0f])
    }
    return out.toString()
  }

  private val HEX = "0123456789abcdef".toCharArray()
}
