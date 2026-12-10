# Push Notifications Setup Guide 🔔

MoneyMate includes real-time push notification support for group members powered by Expo Notifications and Firebase Cloud Messaging (FCM).

When any group member:
- 💸 **Adds a new expense**: All other group members receive an instant alert with the expense title, amount, and payer name.
- 🤝 **Settles debt / records payment**: The recipient and group members receive a confirmation alert.

---

## Architecture Overview

1. **Token Generation**: On device startup / onboarding, the app requests notification permissions via `expo-notifications` and generates an Expo Push Token (`ExponentPushToken[...]`).
2. **Database Sync**: The generated token is automatically synced to the user's record in Supabase (`users.push_token`).
3. **Trigger**: When an expense or settlement is created, `notifyGroupMembersAsync` in `src/services/notification.ts` queries all other members in the group and sends background push notifications through the Expo Push API.

---

## Setup Instructions

### 1. Run Database Migration
Ensure your Supabase `users` table contains the `push_token` column by running the statement from `src/database/schema.sql`:

```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_token TEXT;
```

---

### 2. Configure EAS Project ID
Push notifications require an Expo Application Services (EAS) Project ID.

1. Ensure EAS CLI is installed:
   ```bash
   npm install -g eas-cli
   ```
2. Initialize or link your EAS project:
   ```bash
   eas init
   ```
3. Update `app.json` with your project ID:
   ```json
   "extra": {
     "eas": {
       "projectId": "your-eas-project-id"
     }
   }
   ```

---

### 3. (Android Builds) Firebase Cloud Messaging
For Android standalone APKs:

1. Create a project in [Firebase Console](https://console.firebase.google.com/).
2. Add an Android app with package name `com.bhumikabiyani.moneymate` (from `app.json`; use your own if you fork the app).
3. Download `google-services.json` and place it in the project root (refer to `google-services.json.example`).
4. In Firebase Console, go to Project Settings -> Cloud Messaging and upload your FCM Server Key to Expo via:
   ```bash
   eas credentials
   ```

> **Note on Expo Go (Android)**: In Expo SDK 53+, `expo-notifications` native background handlers are guarded to prevent crashes in Expo Go on Android. For full push notification testing on Android, use a development build (`npx expo run:android`) or standalone preview APK (`eas build -p android --profile preview`).
