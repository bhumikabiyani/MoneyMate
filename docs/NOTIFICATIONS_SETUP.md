# Push notifications

Push is available in the authenticated app after onboarding. Use a native development build with the project's Expo project ID and Android Firebase configuration or iOS APNs credentials. The account screen offers **Enable push notifications**. This is the operating-system permission for receiving pushes. Expense Inbox consent separately controls notification access for capturing payment alerts. [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)

- `register_push_token` assigns the current Expo token to the signed-in account. Token rotation replaces that device's old registration. Sign-out stops Inbox capture first and attempts to delete only that account's current device token before clearing the session.
- Confirmed expense and settlement creates call `notify-space` with the returned entity ID. The server selects recipients, claims the entity once, and processes Expo tickets and receipts. Push failures leave the saved transaction intact. Notifications use generic lock-screen text.
- Opening a notification requires a signed-in, onboarded account and a fresh membership check. Invitation links retain their own flow.

For local verification, use the disposable integration fixture in `scripts/localStage4Push.mjs`. It invokes the real Edge handler with a replacement Expo transport and synthetic tokens. The [API contract](API_CONTRACT.md#notify-space) and [backend setup guide](BACKEND_SETUP.md) describe server deployment and the receipt scheduler.
