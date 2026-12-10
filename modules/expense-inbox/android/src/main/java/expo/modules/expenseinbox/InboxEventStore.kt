package expo.modules.expenseinbox

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import java.io.File

/**
 * Process-wide access to the event log in the app's private files directory.
 * The listener service and the JS module run in the same app process and share
 * one InboxEventLog instance (and therefore one lock).
 */
object InboxEventStore {
  @Volatile private var instance: InboxEventLog? = null

  fun log(context: Context): InboxEventLog {
    instance?.let { return it }
    synchronized(this) {
      instance?.let { return it }
      val created = InboxEventLog(context.applicationContext.filesDir)
      instance = created
      return created
    }
  }

  fun append(context: Context, event: InboxEvent) = log(context).append(event)
}

fun isNotificationAccessEnabled(context: Context): Boolean {
  val enabled = Settings.Secure.getString(
    context.contentResolver,
    "enabled_notification_listeners"
  ) ?: return false
  val pkg = context.packageName
  return enabled.split(':').any { entry ->
    val cn = ComponentName.unflattenFromString(entry)
    if (cn != null) cn.packageName.equals(pkg, ignoreCase = true)
    else entry.equals(pkg, ignoreCase = true)
  }
}
