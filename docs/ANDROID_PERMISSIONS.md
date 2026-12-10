# Android Permissions & Native Features

MoneyMate is Android-first. Several features rely on native Android code, so they
**do not run in Expo Go**. Use a development build (`npx expo run:android`) or an
installable APK (`eas build -p android --profile preview`).

## Permissions by feature

| Feature | Android permission / access | How it is granted | Without it |
|---|---|---|---|
| Sync with your Supabase database | `INTERNET` | Automatic | App cannot load or save data |
| Expense alerts from group members (push) | `POST_NOTIFICATIONS` (Android 13+), `RECEIVE_BOOT_COMPLETED`, `VIBRATE` | Runtime prompt on first launch | No push alerts; everything else works |
| **Expense Inbox** (auto-capture of payments) | Notification access (`BIND_NOTIFICATION_LISTENER_SERVICE`) | User enables **MoneyMate** in *Settings → Notifications → Device & app notifications → Notification access* (the Inbox screen opens this page) | Add expenses manually; nothing is captured |
| CSV export from History | None (file is written to the app cache and shared through the system share sheet) | — | — |
| Home-screen widget | None (widget host is the launcher) | — | See [Widget status](#widget-status) |

`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` and `SYSTEM_ALERT_WINDOW`
(added by Expo defaults / `expo-file-system`) are **removed** via
`android.blockedPermissions`: MoneyMate does not use them (CSV export writes to the
app cache and shares through the system share sheet).

**Backups:** `android:allowBackup` is off and `plugins/withNoBackup.js` adds data
extraction rules, so app data (including the inbox queue) is excluded from Google
Drive backups and from Android 12+ device-to-device transfers.

## Expense Inbox: what is read

The notification listener only looks at notifications from a fixed list of apps
(see `WATCHED_PACKAGES` in `modules/expense-inbox/.../InboxListenerService.kt`):
UPI and wallet apps (Google Pay, PhonePe, Paytm, BHIM, Amazon Pay, ...), a few bank
apps, SMS apps (for bank SMS alerts) and the **Gmail app** (bank and credit-card
alert emails, from the notification preview only). Everything else is ignored,
including personal chats.

From those apps, the listener keeps only notifications that mention an amount in
₹ / Rs / INR, in a small queue in the app's private storage (at most 250 entries).
When MoneyMate opens, the queue is emptied and each entry is parsed: incoming
credits and failed, declined or reversed payments are discarded, and the rest become
suggested expenses stored **on this device only** (AsyncStorage, at most 100) until
you add or ignore them. Nothing is uploaded until you choose a group and save the
expense.

There is **no Gmail account access**: MoneyMate no longer signs in to Google or calls
the Gmail API. Earlier versions could; on first launch the app revokes and deletes
any Google token left on the device by that feature. You can also check
<https://myaccount.google.com/permissions>.

## Widget status

Widget code is included (`src/widgets/GroupBalanceWidget.tsx`), but the widget is
**not yet registered** in builds: the `react-native-android-widget` config plugin is
not configured in `app.json`, so it does not appear in the launcher's widget list.

## Before publishing

These need attention before a Google Play release:

- **Notification access** is a sensitive capability. Play requires a prominent
  in-app disclosure and consent before sending users to the settings page, and a
  clear description in the Data safety form and privacy policy.
- **Data safety form**: financial info (expenses), app activity, and notification
  content processed on device must be declared accurately.
- Verify the final merged manifest of a release build (library permissions such as
  Firebase Messaging's are only visible after a full Gradle build).
- Deep links use the registered `moneymateapp://` scheme (`moneymate://` is not used,
  to avoid clashing with other builds of the app).
