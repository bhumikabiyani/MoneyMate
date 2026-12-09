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

    AsyncFunction("drainEvents") {
      val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      InboxEventStore.drain(ctx)
    }
  }
}
