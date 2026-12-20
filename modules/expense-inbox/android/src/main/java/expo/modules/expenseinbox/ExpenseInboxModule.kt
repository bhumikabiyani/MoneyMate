package expo.modules.expenseinbox

import android.content.Intent
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ExpenseInboxModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpenseInbox")

    Function("isListenerEnabled") {
      val ctx = appContext.reactContext ?: return@Function false
      isNotificationAccessEnabled(ctx)
    }

    AsyncFunction("openAccessSettings") {
      val ctx = appContext.currentActivity ?: appContext.reactContext ?: return@AsyncFunction false
      ctx.startActivity(
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      )
      true
    }

    /** Binds the account new captures belong to; null (signed out) stops capture. */
    AsyncFunction("setCaptureOwner") { owner: String? ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      InboxEventStore.store(ctx).setCaptureOwner(owner)
    }

    /** Authorises capture for the bound account until `untilMs` (capped natively). */
    AsyncFunction("renewCaptureLease") { owner: String, untilMs: Double ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      InboxEventStore.store(ctx).renewLease(owner, untilMs.toLong())
    }

    AsyncFunction("getCaptureOwner") {
      val ctx = appContext.reactContext ?: return@AsyncFunction null
      InboxEventStore.store(ctx).captureOwner()
    }

    /** { owner, state: on | off | paused } for the home-screen widget; null when signed out. */
    AsyncFunction("getCaptureStatus") {
      val ctx = appContext.reactContext ?: return@AsyncFunction null
      InboxEventStore.store(ctx).status()?.let { mapOf("owner" to it.owner, "state" to it.state) }
    }

    AsyncFunction("setAccountCaptureConsent") { owner: String, allowed: Boolean ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      InboxEventStore.store(ctx).setConsent(owner, allowed)
    }

    /**
     * Two-phase drain of one account's queue: returns { batchId, events }. The
     * events stay on disk until ackOwnedDrain(owner, batchId). Only the current
     * capture owner can drain; the pre-account device-wide queue is never drained.
     */
    AsyncFunction("beginOwnedDrain") { owner: String ->
      val ctx = appContext.reactContext
        ?: return@AsyncFunction mapOf("batchId" to null, "events" to emptyList<Map<String, Any?>>())
      val batch = InboxEventStore.store(ctx).beginDrain(owner)
      mapOf("batchId" to batch.batchId, "events" to batch.events.map { InboxEventLog.toMap(it) })
    }

    AsyncFunction("ackOwnedDrain") { owner: String, batchId: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      InboxEventStore.store(ctx).ack(owner, batchId)
    }

    /** Deletes a deleted account's queue and consent (#15). Refused while it is bound. */
    AsyncFunction("forgetOwner") { owner: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      InboxEventStore.store(ctx).forgetOwner(owner)
    }
  }
}
