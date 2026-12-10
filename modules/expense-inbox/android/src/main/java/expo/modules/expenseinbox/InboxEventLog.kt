package expo.modules.expenseinbox

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile

data class InboxEvent(
  val key: String,
  val packageName: String,
  val title: String?,
  val text: String?,
  val postTime: Long
)

/** Events handed to JS. `batchId` must be acknowledged before they are deleted. */
data class InboxBatch(val batchId: String?, val events: List<InboxEvent>)

/**
 * Durable, bounded queue of captured notifications, shared by the listener
 * service (producer) and the JS layer (consumer).
 *
 * Files (all in the app's private files dir):
 *   inbox_events.ndjson           active log, one JSON object per line, append-only
 *   inbox_events.inflight.<id>.ndjson  batch handed to JS (id = unique batch id),
 *                                 deleted only on ack
 *   inbox_events.json             legacy JSON-array store from earlier versions
 *   inbox_events.tmp              scratch file for atomic rewrites
 *
 * Retention: the only place events are dropped is the size-based trim in
 * append(): once the active log exceeds maxFileBytes it keeps the newest
 * maxEvents. Draining, acknowledging and migrating never drop events.
 *
 * Reliability rules:
 * - Appends never rewrite the file. A record cut short by process death is
 *   isolated: the next append starts on a fresh line, and unparseable lines are
 *   skipped when reading.
 * - Every rewrite (trim, legacy migration) writes a temp file, syncs it and
 *   renames it over the target, so a crash leaves either the old or the new
 *   file, never a half-written one.
 * - Draining is two-phase: beginDrain() moves the active log to the in-flight
 *   file and returns it; ack() deletes it once JS has persisted the events. If
 *   the app dies in between, the same batch is returned again (JS de-duplicates
 *   by id), so events are never lost to a crash.
 * - Legacy migration is idempotent: events already present are not added again,
 *   and the legacy file is deleted only after the migrated log is in place.
 *
 * Plain JVM code (no Android APIs) so it can be unit-tested off-device.
 */
class InboxEventLog(
  private val dir: File,
  private val maxEvents: Int = MAX_EVENTS,
  private val maxFileBytes: Long = MAX_FILE_BYTES,
  private val maxFieldChars: Int = MAX_FIELD_CHARS
) {
  private val lock = Any()
  private val active = File(dir, ACTIVE_FILE)
  private val legacy = File(dir, LEGACY_FILE)
  private val tmp = File(dir, TMP_FILE)

  fun append(event: InboxEvent) = synchronized(lock) {
    migrateLegacyLocked()
    val line = encode(event) + "\n"
    FileOutputStream(active, true).use { out ->
      if (endsWithoutNewline(active)) out.write('\n'.code) // isolate a torn record
      out.write(line.toByteArray(Charsets.UTF_8))
      out.fd.sync()
    }
    if (active.length() > maxFileBytes) {
      rewriteLocked(active, readEventsLocked(active).takeLast(maxEvents))
    }
  }

  /**
   * Returns the pending batch. An un-acknowledged batch from an earlier call is
   * returned again (same id) before newer events are handed out.
   */
  fun beginDrain(): InboxBatch = synchronized(lock) {
    migrateLegacyLocked()
    var batch = inflightFileLocked()
    if (batch == null && active.exists() && active.length() > 0) {
      val target = File(dir, INFLIGHT_PREFIX + newBatchId() + INFLIGHT_SUFFIX)
      if (active.renameTo(target)) {
        batch = target
      } else {
        // Rename should not fail within one directory; fall back to copy + delete
        rewriteLocked(target, readEventsLocked(active))
        active.delete()
        batch = target
      }
    }
    if (batch == null) return@synchronized InboxBatch(null, emptyList())
    // The whole batch is handed out (it is bounded by the size-based trim in
    // append); cutting it here would silently drop events on ack.
    val events = readEventsLocked(batch)
    if (events.isEmpty()) {
      batch.delete()
      return@synchronized InboxBatch(null, emptyList())
    }
    InboxBatch(batchIdOf(batch), events)
  }

  /** Deletes the in-flight batch if `batchId` still identifies it. */
  fun ack(batchId: String): Boolean = synchronized(lock) {
    val batch = inflightFileLocked() ?: return@synchronized false
    if (batchIdOf(batch) != batchId) return@synchronized false
    batch.delete()
  }

  /** Events not yet acknowledged (in-flight first, then active). For tests/diagnostics. */
  fun pendingCount(): Int = synchronized(lock) {
    migrateLegacyLocked()
    (inflightFileLocked()?.let { readEventsLocked(it).size } ?: 0) + readEventsLocked(active).size
  }

  // ---------------------------------------------------------------------------

  private fun migrateLegacyLocked() {
    if (!legacy.exists()) return
    val legacyEvents = try {
      val arr = JSONArray(legacy.readText(Charsets.UTF_8))
      (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { decode(it) } }
    } catch (_: Throwable) {
      emptyList() // corrupt legacy store: nothing recoverable
    }
    if (legacyEvents.isNotEmpty()) {
      val current = readEventsLocked(active)
      val already = HashSet<String>()
      current.forEach { already.add(signature(it)) }
      inflightFileLocked()?.let { f -> readEventsLocked(f).forEach { already.add(signature(it)) } }
      val toAdd = legacyEvents.filter { already.add(signature(it)) } // older events first
      // Keep everything: the legacy store was itself capped, and trimming here could drop newer events
      if (toAdd.isNotEmpty()) rewriteLocked(active, toAdd + current)
    }
    legacy.delete() // only after the migrated log has been renamed into place
  }

  private fun readEventsLocked(file: File): List<InboxEvent> {
    if (!file.exists()) return emptyList()
    val lines = try {
      file.readLines(Charsets.UTF_8)
    } catch (_: Throwable) {
      return emptyList()
    }
    val out = ArrayList<InboxEvent>(lines.size)
    for (raw in lines) {
      val line = raw.trim()
      if (line.isEmpty()) continue
      try {
        decode(JSONObject(line))?.let { out.add(it) }
      } catch (_: Throwable) {
        // Torn or malformed record: skip it, keep the rest
      }
    }
    return out
  }

  private fun rewriteLocked(target: File, events: List<InboxEvent>) {
    FileOutputStream(tmp, false).use { out ->
      for (e in events) out.write((encode(e) + "\n").toByteArray(Charsets.UTF_8))
      out.fd.sync()
    }
    if (!tmp.renameTo(target)) {
      // Some filesystems refuse rename-over; replace explicitly
      target.delete()
      if (!tmp.renameTo(target)) throw IllegalStateException("could not replace ${target.name}")
    }
  }

  private fun endsWithoutNewline(file: File): Boolean {
    if (!file.exists() || file.length() == 0L) return false
    RandomAccessFile(file, "r").use { raf ->
      raf.seek(raf.length() - 1)
      return raf.read() != '\n'.code
    }
  }

  /** The single in-flight batch file, if any (oldest first if several survived a crash). */
  private fun inflightFileLocked(): File? =
    dir.listFiles { f -> f.name.startsWith(INFLIGHT_PREFIX) && f.name.endsWith(INFLIGHT_SUFFIX) }
      ?.minByOrNull { it.name }

  private fun batchIdOf(file: File): String =
    file.name.removePrefix(INFLIGHT_PREFIX).removeSuffix(INFLIGHT_SUFFIX)

  /** Sortable and unique: zero-padded time + random suffix. */
  private fun newBatchId(): String =
    String.format("%013d", System.currentTimeMillis()) + "-" + java.util.UUID.randomUUID().toString().substring(0, 8)

  private fun clip(value: String?): String? =
    if (value == null) null else if (value.length > maxFieldChars) value.substring(0, maxFieldChars) else value

  private fun encode(e: InboxEvent): String = JSONObject().apply {
    put("key", e.key)
    put("packageName", e.packageName)
    put("title", clip(e.title) ?: JSONObject.NULL)
    put("text", clip(e.text) ?: JSONObject.NULL)
    put("postTime", e.postTime)
  }.toString()

  private fun decode(o: JSONObject): InboxEvent? {
    val pkg = o.optString("packageName", "")
    if (pkg.isEmpty()) return null
    return InboxEvent(
      key = o.optString("key", ""),
      packageName = pkg,
      title = if (o.isNull("title")) null else clip(o.optString("title")),
      text = if (o.isNull("text")) null else clip(o.optString("text")),
      postTime = o.optLong("postTime", 0L)
    )
  }

  private fun signature(e: InboxEvent) = "${e.packageName}|${e.key}|${e.postTime}|${e.title}|${e.text}"

  companion object {
    const val ACTIVE_FILE = "inbox_events.ndjson"
    const val INFLIGHT_PREFIX = "inbox_events.inflight."
    const val INFLIGHT_SUFFIX = ".ndjson"
    const val LEGACY_FILE = "inbox_events.json"
    const val TMP_FILE = "inbox_events.tmp"
    const val MAX_EVENTS = 250
    /** Trim threshold: roughly 2x MAX_EVENTS of typical (~1 KB) events. */
    const val MAX_FILE_BYTES = 512L * 1024
    /** Matches the JS parser's text cap; also limits how much raw text is stored. */
    const val MAX_FIELD_CHARS = 2000

    fun toMap(e: InboxEvent): Map<String, Any?> = mapOf(
      "key" to e.key,
      "packageName" to e.packageName,
      "title" to e.title,
      "text" to e.text,
      "postTime" to e.postTime
    )
  }
}
