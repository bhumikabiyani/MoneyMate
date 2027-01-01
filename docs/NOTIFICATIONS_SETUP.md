# Push notifications

Push is available in the authenticated app after onboarding. Use a native development build with the project's Expo project ID and Android Firebase configuration or iOS APNs credentials. The account screen offers **Enable push notifications**. This is the operating-system permission for receiving pushes. Expense Inbox consent separately controls notification access for capturing payment alerts. [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)

- `register_push_token` assigns the current Expo token to the signed-in account. Token rotation replaces that device's old registration. Sign-out stops Inbox capture first and attempts to delete only that account's current device token before clearing the session.
- Confirmed expense and settlement creates call `notify-space` with the returned entity ID. The server selects recipients, claims the entity once, and processes Expo tickets and receipts. Push failures leave the saved transaction intact. The text names the space, person and amount, and the recipient's own share.
- **Show details in notifications** in Account turns the names and amounts off for that person, on all their devices (`set_push_details`, on by default). They then get "A new expense was added." Details pass through Expo, and Google or Apple, on the way to the phone, and can show on the lock screen.
- Server changes go out in this order: the database migration first, then the Edge Function. The older function keeps working with the new database (generic text), but the new function fails against the older database.
- Opening a notification requires a signed-in, onboarded account and a fresh membership check. Invitation links retain their own flow.

For local verification, use the disposable integration fixture in `scripts/localStage4Push.mjs`. It invokes the real Edge handler with a replacement Expo transport and synthetic tokens. The [API contract](API_CONTRACT.md#notify-space) and [backend setup guide](BACKEND_SETUP.md) describe server deployment and the receipt scheduler.
