package expo.modules.expenseinbox

import android.app.Notification
import android.content.pm.ApplicationInfo
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * System-bound listener that captures payment-related notifications from UPI
 * apps, bank apps, and SMS apps (bank SMS alerts surface as notifications)
 * and queues them on disk for the JS layer to consume.
 *
 * Reads payment content only for a signed-in account with consent and
 * a valid capture lease (see OwnedInboxStore).
 *
 * Never logs notification content.
 */
class InboxListenerService : NotificationListenerService() {

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    try {
      val pkg = sbn.packageName ?: return
      if (!isCapturable(pkg)) return

      if (InboxEventStore.store(applicationContext).capture { readPayment(sbn, pkg) }) {
        InboxWidget.requestUpdate(applicationContext)
      }
    } catch (t: Throwable) {
      // A listener must never crash; failures are swallowed.
    }
  }

  /** Called under the owner lock only after consent, Android access and the lease are verified. */
  private fun readPayment(sbn: StatusBarNotification, pkg: String): InboxEvent? {
    val notification = sbn.notification ?: return null
    // Android's bundled group summary repeats its child alerts; skip it
    if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return null

    val extras = notification.extras ?: return null
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
    // Use EVERY text source the notification offers (expanded big text, the
    // multi-line preview array, collapsed text), deduped and joined — email
    // previews truncate, so more surface = fewer missed amounts/payees.
    val textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
      ?.joinToString(" ") { it.toString() }
    val text = listOfNotNull(
      extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
      textLines,
      extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
    ).filter { it.isNotBlank() }.distinct().joinToString(" ").ifBlank { null }

    // Needs an amount; failed / declined / reversed payments are never stored
    if (!InboxCapturePolicy.shouldCapture(title, text)) return null

    val key = sbn.key ?: ""
    // Apps often re-post or update the same alert within seconds; capture it once
    val signature = InboxCapturePolicy.signature(pkg, key, notification.`when`, title, text)
    if (!RECENT.firstSighting(signature, SystemClock.elapsedRealtime())) return null

    return InboxEvent(key, pkg, title, text, sbn.postTime)
  }

  /**
   * Debug-only synthetic test mode: in a debuggable build, while the marker file
   * `files/inbox_synthetic_only` exists, ONLY notifications posted from adb
   * (`com.android.shell`) are considered and every real app is ignored, so device
   * tests never capture real payment notifications. Release builds are never
   * debuggable, so this path cannot activate there.
   */
  private fun isCapturable(pkg: String): Boolean {
    if (syntheticOnly()) return pkg == SHELL_PACKAGE
    return WATCHED_PACKAGES.contains(pkg)
  }

  /**
   * Three independent conditions, all required:
   * - BuildConfig.DEBUG: compile-time constant of this library, false in release
   *   variants (the branch is dead code there);
   * - FLAG_DEBUGGABLE: the installed app is a debuggable build;
   * - the marker file, which only `adb shell run-as` (debuggable apps only) can create.
   */
  private fun syntheticOnly(): Boolean =
    BuildConfig.DEBUG &&
      (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0 &&
      java.io.File(filesDir, SYNTHETIC_ONLY_MARKER).exists()

  companion object {
    private const val SYNTHETIC_ONLY_MARKER = "inbox_synthetic_only"
    private const val SHELL_PACKAGE = "com.android.shell"

    /** Shared across service instances; 10 s window, bounded. */
    private val RECENT = RecentSignatures(windowMs = 10_000L, capacity = 64)

    private val WATCHED_PACKAGES = setOf(
      // UPI apps
      "com.google.android.apps.nbu.paisa.user", // Google Pay India
      "net.one97.paytm",
      "com.phonepe.app",
      "in.org.npci.upiapp",                     // BHIM
      "com.amazon.mShop.android.shopping",      // Amazon Pay
      "com.mobikwik_new",
      "com.freecharge.android",
      "com.myairtelapp",
      // Bank apps
      "com.hdfcbank.payzapp",
      "com.snapwork.hdfc",                      // HDFC Bank
      "com.csam.icici.bank.imobile",            // ICICI iMobile
      "com.sbi.lotusintouch",                   // YONO SBI
      "com.axis.mobile",
      "com.msf.kbank.mobile",                   // Kotak 811
      // SMS apps — bank debit alert SMS surface here as notifications
      "com.google.android.apps.messaging",
      "com.samsung.android.messaging",
      "com.android.messaging",
      "com.android.mms",
      // Gmail — bank alert emails are captured from their notification preview
      // (there is no direct Gmail API access)
      "com.google.android.gm"
    )
  }
}
