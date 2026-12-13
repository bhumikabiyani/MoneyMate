package expo.modules.expenseinbox

/**
 * Capture rules for the notification listener. Plain JVM code (no Android APIs)
 * so it can be unit-tested off-device.
 */
object InboxCapturePolicy {
  /** Must match MAX_HAYSTACK_LEN in src/services/inboxParse.ts. */
  const val MAX_HAYSTACK_CHARS = 2000

  private val AMOUNT_HINT = Regex("₹|\\bRs\\.?\\b|\\bINR\\b", RegexOption.IGNORE_CASE)

  /** Same words as IGNORE_RE in src/services/inboxParse.ts. */
  private val IGNORE_HINT =
    Regex("\\b(failed|declined|reversed|reversal|cancelled|unsuccessful)\\b", RegexOption.IGNORE_CASE)

  // Exactly JavaScript's \s (so native and JS haystacks match), spelled out as a
  // character class: Android's ICU regex engine rejects the (?U) /
  // UNICODE_CHARACTER_CLASS flag, which made this class fail to initialise on
  // devices and silently dropped every notification.
  private val WHITESPACE = Regex("[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")

  /**
   * The text the JS parser will look at: title + text, whitespace-collapsed and
   * capped. Applying the native filters to exactly this text keeps native and JS
   * decisions identical (e.g. "failed" in a long email footer beyond the cap is
   * ignored by both).
   */
  fun haystack(title: String?, text: String?): String {
    val joined = listOf(title ?: "", text ?: "").joinToString(" ").replace(WHITESPACE, " ").trim()
    return if (joined.length > MAX_HAYSTACK_CHARS) joined.substring(0, MAX_HAYSTACK_CHARS) else joined
  }

  /** Worth storing: mentions an amount and is not a failed/declined/reversed payment. */
  fun shouldCapture(title: String?, text: String?): Boolean {
    val h = haystack(title, text)
    if (h.isEmpty() || !AMOUNT_HINT.containsMatchIn(h)) return false
    return !IGNORE_HINT.containsMatchIn(h)
  }

  /**
   * Identity of one posting of one notification. `whenMs` is the notification's
   * own timestamp (Notification.when): apps keep it when they re-post/update the
   * same alert, but a new payment gets a new one, so identical-looking separate
   * payments are not merged.
   */
  fun signature(packageName: String, key: String, whenMs: Long, title: String?, text: String?): String =
    "$packageName|$key|$whenMs|${haystack(title, text).hashCode()}"
}

/**
 * Remembers recently seen notification signatures for `windowMs`, so a re-post
 * of the same notification within the window is captured once. Bounded: keeps
 * at most `capacity` entries (oldest evicted), unlike a single "last signature"
 * slot which lets alternating re-posts (A, B, A) through.
 */
class RecentSignatures(private val windowMs: Long = 10_000L, private val capacity: Int = 64) {
  private val seen = LinkedHashMap<String, Long>()

  /** True if `signature` was not seen within the window (and records it). */
  @Synchronized
  fun firstSighting(signature: String, nowMs: Long): Boolean {
    val it = seen.entries.iterator()
    while (it.hasNext()) {
      if (nowMs - it.next().value >= windowMs) it.remove()
    }
    val last = seen[signature]
    if (last != null && nowMs - last < windowMs) return false
    seen.remove(signature)
    seen[signature] = nowMs
    while (seen.size > capacity) seen.remove(seen.keys.first())
    return true
  }
}
