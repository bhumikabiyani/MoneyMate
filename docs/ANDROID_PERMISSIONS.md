# Android Permissions & Native Features

MoneyMate is Android-first. Several features rely on native Android code, so they
**do not run in Expo Go**. Use a development build (`npx expo run:android`) or an
installable APK (`eas build -p android --profile preview`).

## Permissions by feature

| Feature | Android permission / access | How it is granted | Without it |
|---|---|---|---|
| Sync with your Supabase database | `INTERNET` | Automatic | App cannot load or save data |
| Expense alerts from space members (push) | `POST_NOTIFICATIONS` (Android 13+), `RECEIVE_BOOT_COMPLETED`, `VIBRATE` | Push permission is deferred to a later, in-context action. | No push alerts |
| **Expense Inbox** (auto-capture of payments) | Notification access (`BIND_NOTIFICATION_LISTENER_SERVICE`) | Onboarding explains what MoneyMate reads. **Allow notification access** opens Android settings if an OS grant is needed. **Not now** continues setup. | Nothing is captured |
| Haptic feedback (saves, chip and tab selection, Add button) | `VIBRATE` (already declared for push; `expo-haptics`) | Automatic | No vibration; nothing else changes |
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

The listener reads notification content only with an active account lease, Android
notification access, and an affirmative choice for that account on this device.
Android's app-wide grant alone cannot enable capture when accounts switch. Turn
it off under *Settings → Notifications → Device & app notifications → Notification access*.

From those apps, the listener keeps only notifications that mention an amount in
₹ / Rs / INR, in a small queue in the app's private storage (at most 250 entries).
When MoneyMate opens, the queue is emptied and each entry is parsed: incoming
credits and failed, declined or reversed payments are discarded, and the rest become
suggested expenses stored **on this device only** (AsyncStorage, at most 100) until
you add or ignore them. Nothing is uploaded until you choose a group and save the
expense.

Google sign-in authenticates the MoneyMate account. Gmail alert processing uses only
the Android notification preview. On first launch the app revokes and deletes
any Google token left on the device by that feature. You can also check
<https://myaccount.google.com/permissions>.

## Widget status

The home-screen widget (`src/widgets/`) is registered in `app.json` through the
`react-native-android-widget` config plugin, so it appears in the launcher's widget
list. It shows one space's name and balance to anyone who can see the home screen;
signed out, it shows neither.

A second widget, **Expense Inbox** (`src/widgets/ExpenseInboxWidget.tsx`), shows how
many detected payments wait for review. It shows shops and amounts only if the person
picks "Show payments" in its setup, and only while that account is signed in; signed
out, it shows no Inbox data. It reads the Inbox kept on the phone and makes no network
calls. After storing a capture, the notification listener sends the widget a plain
update broadcast inside the app, with no payment content (`InboxWidget.kt`). The "+"
opens the payment in the app; nothing is saved from the home screen.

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
