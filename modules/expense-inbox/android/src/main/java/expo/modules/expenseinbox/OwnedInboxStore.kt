package expo.modules.expenseinbox

import java.io.File
import java.io.IOException

/**
 * The account captures belong to, and until when capture is authorised.
 * `untilMs` is a lease: it is renewed only when the app confirms the account's
 * session with the server, so capture stops on its own if the app is not opened
 * (or the session cannot be confirmed) for the lease period.
 */
data class CaptureGrant(val owner: String, val untilMs: Long)

/**
 * What the home-screen widget may say: the bound account, and whether capture is
 * "on", "off" (no consent or Android access) or "paused" (lease expired).
 */
data class CaptureStatus(val owner: String, val state: String)

/** Where the grant is persisted (SharedPreferences on Android, memory in tests). */
interface OwnerStore {
  fun get(): CaptureGrant?
  fun set(grant: CaptureGrant?): Boolean
  fun hasConsent(owner: String): Boolean
  fun setConsent(owner: String, allowed: Boolean): Boolean
}

/**
 * Per-account isolation of captured notifications (issue #8).
 *
 * - Capture requires account consent, Android access and a valid account lease.
 *   With no account (signed out, switch in progress) or an expired lease, events
 *   are dropped: nothing captured without a confirmed account is kept.
 * - Binding an account (setCaptureOwner) does not by itself authorise capture: a
 *   new account starts with no lease; renewLease is called once the session has
 *   been confirmed online. Re-binding the same account keeps its lease.
 * - Each owner has its own two-phase queue in `files/inbox_owned/<owner>/`.
 *   A drain or ack is honoured only for the bound account (also after its lease
 *   expired: expiry stops new captures, it does not hide what was captured).
 * - The device-wide queue of earlier versions (`files/inbox_events*`) is
 *   quarantined: this class never reads, moves or deletes it.
 * - The owner check and the append happen under one lock: once
 *   setCaptureOwner(null) returns, no capture still in progress can write into
 *   the previous owner's queue.
 *
 * Plain JVM code (no Android APIs) so it can be unit-tested off-device.
 */
class OwnedInboxStore(
  private val filesDir: File,
  private val owners: OwnerStore,
  private val clock: () -> Long = { System.currentTimeMillis() },
  private val hasAndroidAccess: () -> Boolean
) {
  private val lock = Any()
  private val logs = HashMap<String, InboxEventLog>()
  private var grant: CaptureGrant? = null
  private var loaded = false
  private val blockedConsent = mutableSetOf<String>()

  /** The account currently authorized to capture, or null. */
  fun captureOwner(): String? = synchronized(lock) { activeLocked()?.owner }

  /** The bound account, whether or not its lease is still valid. */
  fun boundOwner(): String? = synchronized(lock) { grantLocked()?.owner }

  /** The bound account's capture status, or null when signed out. */
  fun status(): CaptureStatus? = synchronized(lock) {
    val bound = grantLocked() ?: return@synchronized null
    CaptureStatus(bound.owner, when {
      !allowedLocked(bound.owner) -> "off"
      bound.untilMs <= clock() -> "paused"
      else -> "on"
    })
  }

  /**
   * Binds (or clears, with null) the account captures belong to. A different
   * account starts without a lease (no capture until renewLease); the same
   * account keeps its lease. False if the id is invalid or the write fails.
   */
  fun setCaptureOwner(next: String?): Boolean = synchronized(lock) {
    if (next == null) return@synchronized saveLocked(null)
    if (!isValidOwner(next)) return@synchronized false
    val current = grantLocked()
    saveLocked(if (current?.owner == next) current else CaptureGrant(next, 0L))
  }

  /**
   * Authorises capture for the bound account until `untilMs`, capped at
   * MAX_LEASE_MS from now. False if `owner` is not the bound account or the
   * deadline is not in the future.
   */
  fun renewLease(owner: String, untilMs: Long): Boolean = synchronized(lock) {
    val current = grantLocked() ?: return@synchronized false
    if (current.owner != owner) return@synchronized false
    val now = clock()
    val until = minOf(untilMs, now + MAX_LEASE_MS)
    if (until <= now) return@synchronized false
    saveLocked(CaptureGrant(owner, until))
  }

  /** An OS grant is app-wide, so only an explicit decision for the bound account can enable capture. */
  fun setConsent(owner: String, allowed: Boolean): Boolean = synchronized(lock) {
    if (grantLocked()?.owner != owner || (allowed && !hasAndroidAccess())) return@synchronized false
    blockedConsent.add(owner)
    val revoked = revocationFile(owner)
    if (!allowed) {
      // Record denial independently before touching preferences. A listener
      // started before JS must still see the denial if that write fails.
      try {
        revoked.createNewFile()
      } catch (_: IOException) {
        // Still try to clear durable consent if the marker cannot be written.
      }
    }
    if (!owners.setConsent(owner, allowed)) return@synchronized false
    if (allowed && revoked.exists() && !revoked.delete()) return@synchronized false
    blockedConsent.remove(owner)
    true
  }

  /** Reads the alert and enqueues it under the same account lock. */
  fun capture(readEvent: () -> InboxEvent?): Boolean = synchronized(lock) {
    val active = activeLocked() ?: return@synchronized false
    val event = readEvent() ?: return@synchronized false
    logLocked(active.owner).append(event)
    true
  }

  fun beginDrain(requester: String): InboxBatch = synchronized(lock) {
    if (!isValidOwner(requester) || requester != grantLocked()?.owner) return@synchronized InboxBatch(null, emptyList())
    logLocked(requester).beginDrain()
  }

  fun ack(requester: String, batchId: String): Boolean = synchronized(lock) {
    if (!isValidOwner(requester) || requester != grantLocked()?.owner) return@synchronized false
    logLocked(requester).ack(batchId)
  }

  /**
   * Deletes everything stored for an account that no longer exists (account
   * deletion, #15): its queued notifications, its consent and its revocation
   * marker. Refused while that account is still bound, so it can only follow a
   * sign-out (which stops capture first). Returns true once nothing remains.
   */
  fun forgetOwner(owner: String): Boolean = synchronized(lock) {
    if (!isValidOwner(owner) || grantLocked()?.owner == owner) return@synchronized false
    logs.remove(owner)
    val dir = File(File(filesDir, OWNED_DIR), owner)
    val queueGone = !dir.exists() || dir.deleteRecursively()
    val consentGone = try { owners.setConsent(owner, false) } catch (_: Exception) { false }
    val marker = revocationFile(owner)
    val markerGone = !marker.exists() || marker.delete()
    blockedConsent.remove(owner)
    queueGone && consentGone && markerGone
  }

  /** For tests and diagnostics. */
  fun pendingCount(of: String): Int = synchronized(lock) {
    if (!isValidOwner(of)) 0 else logLocked(of).pendingCount()
  }

  private fun grantLocked(): CaptureGrant? {
    if (!loaded) {
      grant = owners.get()?.takeIf { isValidOwner(it.owner) }
      loaded = true
    }
    return grant
  }

  private fun activeLocked(): CaptureGrant? = grantLocked()?.takeIf {
    it.untilMs > clock() && allowedLocked(it.owner)
  }

  private fun allowedLocked(owner: String) = owner !in blockedConsent &&
    !revocationFile(owner).exists() && owners.hasConsent(owner) && hasAndroidAccess()

  private fun revocationFile(owner: String) = File(filesDir, "inbox_consent_revoked.$owner")

  private fun saveLocked(next: CaptureGrant?): Boolean {
    // Keep this process from capturing after a failed write. The caller must
    // still retry, because a new process could otherwise read the old grant.
    grant = null
    loaded = true
    if (!owners.set(next)) return false
    grant = next
    return true
  }

  private fun logLocked(of: String): InboxEventLog =
    logs.getOrPut(of) {
      val dir = File(File(filesDir, OWNED_DIR), of)
      dir.mkdirs()
      InboxEventLog(dir)
    }

  companion object {
    const val OWNED_DIR = "inbox_owned"
    /** Hard ceiling for a lease, whatever JS asks for. */
    const val MAX_LEASE_MS = 30L * 24 * 60 * 60 * 1000
    /** Account ids are UUIDs; anything else (path separators, dots) is refused. */
    private val OWNER_PATTERN = Regex("^[A-Za-z0-9-]{8,64}$")
    fun isValidOwner(value: String): Boolean = OWNER_PATTERN.matches(value)
  }
}
