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

    /**
     * Two-phase drain: returns { batchId, events }. The events stay on disk until
     * ackDrain(batchId) is called after JS has persisted them; an un-acked batch
     * is returned again on the next call (e.g. after the app was killed).
     */
    AsyncFunction("beginDrain") {
      val ctx = appContext.reactContext
        ?: return@AsyncFunction mapOf("batchId" to null, "events" to emptyList<Map<String, Any?>>())
      val batch = InboxEventStore.log(ctx).beginDrain()
      mapOf("batchId" to batch.batchId, "events" to batch.events.map { InboxEventLog.toMap(it) })
    }

    AsyncFunction("ackDrain") { batchId: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      InboxEventStore.log(ctx).ack(batchId)
    }

    /** Legacy one-shot drain (begin + immediate ack). Kept for compatibility. */
    AsyncFunction("drainEvents") {
      val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      val log = InboxEventStore.log(ctx)
      val batch = log.beginDrain()
      batch.batchId?.let { log.ack(it) }
      batch.events.map { InboxEventLog.toMap(it) }
    }
  }
}
