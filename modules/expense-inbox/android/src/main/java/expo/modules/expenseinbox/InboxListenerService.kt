package expo.modules.expenseinbox

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * System-bound listener that captures payment-related notifications from UPI
 * apps, bank apps, and SMS apps (bank SMS alerts surface as notifications)
 * and queues them on disk for the JS layer to consume.
 */
class InboxListenerService : NotificationListenerService() {

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    try {
      val pkg = sbn.packageName ?: return
      if (!WATCHED_PACKAGES.contains(pkg)) return

      val extras = sbn.notification?.extras ?: return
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

      val haystack = listOfNotNull(title, text).joinToString(" ")
      if (!AMOUNT_HINT.containsMatchIn(haystack)) return

      InboxEventStore.append(
        applicationContext,
        InboxEvent(
          key = sbn.key ?: "",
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
    private val AMOUNT_HINT = Regex("₹|\\bRs\\.?\\b|\\bINR\\b", RegexOption.IGNORE_CASE)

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
      // Gmail — bank alert emails surface here as notifications (realtime capture;
      // the Gmail API sync remains as the full-body backstop)
      "com.google.android.gm"
    )
  }
}
