package expo.modules.expenseinbox

import android.app.Notification
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * System-bound listener that captures payment-related notifications from UPI
 * apps, bank apps, and SMS apps (bank SMS alerts surface as notifications)
 * and queues them on disk for the JS layer to consume.
 *
 * Never logs notification content.
 */
class InboxListenerService : NotificationListenerService() {

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    try {
      val pkg = sbn.packageName ?: return
      if (!WATCHED_PACKAGES.contains(pkg)) return

      val notification = sbn.notification ?: return
      // Android's bundled group summary repeats its child alerts; skip it
      if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return

      val extras = notification.extras ?: return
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
      if (!InboxCapturePolicy.shouldCapture(title, text)) return

      val key = sbn.key ?: ""
      // Apps often re-post or update the same alert within seconds; capture it once
      val signature = InboxCapturePolicy.signature(pkg, key, notification.`when`, title, text)
      if (!RECENT.firstSighting(signature, SystemClock.elapsedRealtime())) return

      InboxEventStore.append(
        applicationContext,
        InboxEvent(
          key = key,
          packageName = pkg,
          title = title,
          text = text,
          postTime = sbn.postTime
        )
      )
    } catch (t: Throwable) {
      // A listener must never crash; failures are swallowed.
    }
  }

  companion object {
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
