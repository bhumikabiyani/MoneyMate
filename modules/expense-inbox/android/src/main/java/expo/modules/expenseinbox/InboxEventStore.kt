package expo.modules.expenseinbox

import android.content.ComponentName
import android.content.Context
import android.provider.Settings

/**
 * Process-wide access to the per-account notification queues. The listener
 * service and the JS module run in the same app process and share one
 * OwnedInboxStore (and therefore one lock). The capture grant (account + lease)
 * is persisted so the listener keeps working when the process starts without
 * JS, but only until the lease runs out.
 */
object InboxEventStore {
  @Volatile private var instance: OwnedInboxStore? = null

  fun store(context: Context): OwnedInboxStore {
    instance?.let { return it }
    synchronized(this) {
      instance?.let { return it }
      val app = context.applicationContext
      val created = OwnedInboxStore(app.filesDir, PrefsOwnerStore(app)) {
        isNotificationAccessEnabled(app)
      }
      instance = created
      return created
    }
  }

}

private class PrefsOwnerStore(context: Context) : OwnerStore {
  private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  override fun get(): CaptureGrant? {
    val owner = prefs.getString(KEY_OWNER, null) ?: return null
    // A grant saved without a lease (earlier builds) authorises nothing until renewed.
    return CaptureGrant(owner, prefs.getLong(KEY_UNTIL, 0L))
  }
  override fun set(grant: CaptureGrant?): Boolean {
    val edit = prefs.edit()
    if (grant == null) edit.remove(KEY_OWNER).remove(KEY_UNTIL)
    else edit.putString(KEY_OWNER, grant.owner).putLong(KEY_UNTIL, grant.untilMs)
    return edit.commit() // synchronous: report a failed disk write to the caller
  }

  override fun hasConsent(owner: String): Boolean = prefs.getBoolean("capture_consent_v1.$owner", false)

  override fun setConsent(owner: String, allowed: Boolean): Boolean {
    val key = "capture_consent_v1.$owner"
    val edit = prefs.edit()
    return (if (allowed) edit.putBoolean(key, true) else edit.remove(key)).commit()
  }

  companion object {
    const val PREFS = "expense_inbox"
    const val KEY_OWNER = "capture_owner"
    const val KEY_UNTIL = "capture_until"
  }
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
