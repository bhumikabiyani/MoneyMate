package expo.modules.expenseinbox

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class InboxEvent(
  val key: String,
  val packageName: String,
  val title: String?,
  val text: String?,
  val postTime: Long
)

/**
 * File-backed FIFO queue shared between the listener service and the JS layer.
 * Kept deliberately simple: whole-file JSON, synchronized, bounded size.
 */
object InboxEventStore {
  private const val FILE_NAME = "inbox_events.json"
  private const val MAX_EVENTS = 250

  @Synchronized
  fun append(context: Context, event: InboxEvent) {
    val file = File(context.filesDir, FILE_NAME)
    val arr = readArray(file)
    arr.put(JSONObject().apply {
      put("key", event.key)
      put("packageName", event.packageName)
      put("title", if (event.title != null) event.title else JSONObject.NULL)
      put("text", if (event.text != null) event.text else JSONObject.NULL)
      put("postTime", event.postTime)
    })
    while (arr.length() > MAX_EVENTS) arr.remove(0)
    file.writeText(arr.toString())
  }

  /** Returns all queued events and clears the store. */
  @Synchronized
  fun drain(context: Context): List<Map<String, Any?>> {
    val file = File(context.filesDir, FILE_NAME)
    if (!file.exists()) return emptyList()
    val arr = readArray(file)
    file.writeText("[]")
    val out = ArrayList<Map<String, Any?>>(arr.length())
    for (i in 0 until arr.length()) {
      val o = arr.optJSONObject(i) ?: continue
      out.add(mapOf(
        "key" to o.optString("key"),
        "packageName" to o.optString("packageName"),
        "title" to (if (o.isNull("title")) null else o.optString("title")),
        "text" to (if (o.isNull("text")) null else o.optString("text")),
        "postTime" to o.optLong("postTime")
      ))
    }
    return out
  }

  private fun readArray(file: File): JSONArray {
    if (!file.exists()) return JSONArray()
    return try {
      JSONArray(file.readText())
    } catch (t: Throwable) {
      // Corrupted store: start fresh rather than dropping the listener.
      JSONArray()
    }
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
