# MoneyMate 💸

<p align="center">
  <b>A self-hosted finance tracker & Splitwise-inspired expense manager for friends, partners, and roommates</b>
</p>

<p align="center">
  Track shared expenses • Automate monthly budgets • Settle debts • Build better money habits
</p>

---

## 💡 Why MoneyMate?

Most expense-sharing and budgeting apps are either locked behind monthly subscriptions, filled with ads, or impose restrictive daily transaction limits.

**MoneyMate** is 100% free, open-source, and self-hosted on your own Supabase database:

- 🚫 **No daily expense limits** — log as many transactions as you need
- 🔓 **No paywalls or premium tiers** — all features are unlocked
- 🔐 **Total privacy & data ownership** — financial data lives exclusively in your personal Supabase database
- 🏠 **Unified shared & personal tracking** — manage roommate/couple expenses alongside private personal logs in one place

---

## 📸 Preview

<p align="center">
  <img src="./assets/homePage.jpeg" width="28%" />
  &nbsp;
  <img src="./assets/screen1.jpeg" width="28%" />
  &nbsp;
  <img src="./assets/analytics.jpeg" width="28%" />
</p>

---

# ✨ Core Features

### 👥 Smart Expense Splitting & Debt Minimization
- Split expenses equally or with custom amounts among members.
- Automatic **Splitwise-inspired debt simplification engine** that calculates the minimum number of transactions needed to settle up.
- **1-Click Debt Settle**: Record payments instantly to clear balances.

<p align="center">
  <img src="./assets/expensesShare.jpeg" width="260"/>
</p>

---

### 📂 Shared & Personal Groups with Automated Lifecycle
- **Shared Groups**: Perfect for roommates, couples, trips, and shared household bills.
- **Automated Monthly Personal Groups**: Generates a clean `Personal - Month Year` group each month (e.g. `Personal - November 2026`) and automatically archives previous months.
- **Archive & Unarchive**: Completed groups can be archived to keep your active dashboard clutter-free, while remaining fully accessible in read-only mode for historical reference.

<p align="center">
  <img src="./assets/groupCreation.jpeg" width="260"/>
</p>

---

### 🔔 Real-Time Push Notifications
- **Expense Alerts**: Group members receive instant push notifications whenever someone adds an expense (`💸 New Expense in Goa Trip: Alex added 'Dinner' for ₹1,200`).
- **Settlement Confirmations**: Instant alert when someone records a payment (`🤝 Debt Settled: Alex paid ₹600 to Taylor`).
- Uses Android notification channels; push delivery needs a development build or APK (not Expo Go).

---

### 🎯 Monthly Budgets & Spending Limits
- Set monthly budget limits per category (e.g. ₹5,000 for Food, ₹2,000 for Entertainment).
- **Live Progress Bars**: Real-time visual meters that change color as you approach or exceed your budget.
- **Smart Calculation**: Only counts your personal split proportion from shared groups plus 100% of your personal expenses.

---

### 📊 Revamped Spending Analytics
- Filter analytics by **All Groups** or select a specific shared/personal group.
- View category-wise spending percentages and top spending categories with custom color tags.
- Detailed date filtering: **This Month**, **Last Month**, or **Custom Date Ranges**.

<p align="center">
  <img src="./assets/analytics.jpeg" width="260"/>
</p>

---

### 📥 Expense Inbox (Android auto-capture)
- With your permission, reads payment notifications from UPI apps, bank SMS alerts and bank alert emails shown by the Gmail app, and turns them into suggested expenses.
- Review each suggestion, pick a group and save, or ignore it. Suggestions stay on your device until you save them.
- Failed, declined and reversed payments are skipped; the same payment reported by two apps is only suggested once.
- Requires **Notification access** (granted in Android settings) and a development build or APK. MoneyMate does not sign in to your Google account. See [`docs/ANDROID_PERMISSIONS.md`](./docs/ANDROID_PERMISSIONS.md).

---

### 📜 Transaction History & Filtering
- Chronological list of all expenses and settlements across all groups.
- Filter transactions by group, date range, or category.
- Tap any transaction to view details or delete it with 1-tap.

---

### 💰 "Saved Instead" Impulse Tracker
- Track instances where you resisted an impulse purchase (e.g., resisted ordering takeout or buying impulsive clothes).
- Logs how much money you saved and displays celebratory monthly self-control milestones on your dashboard.

<p align="center">
  <img src="./assets/impulseControl.jpeg" width="260"/>
</p>

---

### 🏷️ Custom Expense Categories
- Pre-loaded with 10 essential categories: *Food, Online Grocery, Offline Grocery, Shopping, Travel, Entertainment, Bills, Health, Home, Other*.
- Create and save **unlimited custom categories** with any emoji directly from the expense modal.

---

### 📱 Android Home Screen Widget (in progress)
- A group widget with a quick "Add Expense" button is included in the code (`src/widgets/`).
- It is **not yet registered in builds** (the widget config plugin still needs to be configured), so it does not appear in the launcher's widget list yet. Its button uses the app's `moneymateapp://` link scheme.

---

# 🛠 Tech Stack

| Area | Technology |
|---|---|
| **Mobile Framework** | React Native (Expo SDK) |
| **Language** | TypeScript |
| **Styling** | NativeWind (TailwindCSS) |
| **Backend & Database** | Supabase (PostgreSQL) |
| **Push Notifications** | Expo Notifications + Firebase Cloud Messaging |
| **Expense Inbox** | Custom Expo native module (Kotlin `NotificationListenerService`) |
| **Widgets** | React Native Android Widget (not yet registered in builds) |
| **Local Security** | Expo SecureStore |

---

# 🚀 Getting Started (Step-by-Step Setup)

Setting up MoneyMate takes less than 10 minutes. Follow these straightforward steps to get it running on your device:

---

### Step 1: Clone the Repository & Install Dependencies

Ensure you have **Node.js (v18+)** and **npm** installed on your machine.

```bash
git clone https://github.com/bhumikabiyani/MoneyMate.git
cd MoneyMate
npm install
```

---

### Step 2: Set Up Free Supabase Database

MoneyMate uses Supabase as its free, serverless PostgreSQL database.

1. Go to [supabase.com](https://supabase.com) and create a free account.
2. Click **New Project**, choose a project name (e.g., `MoneyMate`), set a database password, and choose your preferred region.
3. Once your project provisions, click **SQL Editor** in the left sidebar.
4. Click **New query**, then copy and paste the entire contents of [`src/database/schema.sql`](./src/database/schema.sql) into the editor.
5. Click **Run**. This will create all the required tables (`users`, `groups`, `expenses`, `expense_splits`, `settlements`, `budgets`, `savings`, `categories`) and seed default categories.

---

### Step 3: Configure Environment Variables

1. In your Supabase dashboard, navigate to **Project Settings** (gear icon) ➔ **API**.
2. Find:
   - **Project URL**
   - **anon (public) Key**
3. Create a `.env` file in the root of your `MoneyMate` folder (see [`.env.example`](./.env.example)):

```env
EXPO_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
```

> [!NOTE]
> `.env` is automatically gitignored so your personal database keys will never be accidentally committed to GitHub.

---

### Step 4: Run the App

MoneyMate includes custom native Android code (the Expense Inbox notification
listener) and native libraries (push notifications, widgets), so it **does not run
in Expo Go**. Use a development build instead:

1. Android builds need a `google-services.json` in the project root. If you are not
   setting up push notifications yet, copy the placeholder:
   ```bash
   cp google-services.json.example google-services.json
   ```
   (Push notifications will not work until you replace it with your own Firebase
   file; see Step 5. `google-services.json` is gitignored; cloud builds get it from
   an EAS file variable, see [docs/BUILD_AND_RELEASE.md](./docs/BUILD_AND_RELEASE.md).)
2. With Android Studio / the Android SDK installed and a device or emulator connected:
   ```bash
   npx expo run:android
   ```
   This builds and installs the app, then starts the development server. Afterwards
   you can start the server alone with `npx expo start` and reopen the installed app.

No Android tooling? Build an installable APK in the cloud instead (see
[Build Standalone Android APK](#-build-standalone-android-apk)).

Android is the supported platform. iOS is not configured (the Expense Inbox and
widgets are Android-only).

Once launched, follow the quick profile setup screen to choose your name and avatar!

---

### Step 5 (Optional): Enabling Push Notifications

MoneyMate includes built-in push notification support for expense alerts and settlements.

1. **Install EAS CLI** (if not already installed):
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. **Link your EAS project**:
   ```bash
   eas init
   ```
   This will update `app.json` with your unique `projectId`.
3. **Android Configuration (FCM)**:
   - Create a project in [Firebase Console](https://console.firebase.google.com/).
   - Download your `google-services.json` and place it in the root folder (see [`google-services.json.example`](./google-services.json.example)).
   - Upload your FCM Server Key to Expo via `eas credentials`.
4. 📖 **For complete details and troubleshooting**, see [`docs/NOTIFICATIONS_SETUP.md`](./docs/NOTIFICATIONS_SETUP.md).

---

# 📦 Build Standalone Android APK

> Full build, OTA update, environment and rollback guide: [`docs/BUILD_AND_RELEASE.md`](./docs/BUILD_AND_RELEASE.md).
> Preview builds produce an installable APK; production builds produce an App Bundle (`.aab`) for Google Play.

If you want an installable Android `.apk` file that you and the people you share finances with can install directly:

1. Install and login to EAS:
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. Run the build command:
   ```bash
   eas build --platform android --profile preview
   ```
3. When the build completes, download the generated APK link directly to your Android device and install it!

---

# 🎨 Customization

MoneyMate is designed to be easily customized for your specific workflow:

- **Categories**: Modify default categories in [`src/utils/constants.ts`](./src/utils/constants.ts).
- **Theme & Colors**: Customize the primary brand color palette in [`tailwind.config.js`](./tailwind.config.js).
- **N-Person Groups**: Read the [Code Customization Guide](./docs/CUSTOMIZATION.md) for tips on extending group workflows.
- **Database Schema**: Add new columns or indexes in [`src/database/schema.sql`](./src/database/schema.sql).

---

# 🔐 Privacy & Data Ownership

MoneyMate was built as a self-hosted personal finance solution. Unlike commercial apps where financial transactions and contact lists live on third-party servers:

- You control your own backend database.
- No third-party tracking, analytics, or advertising SDKs.
- Multi-device syncing occurs directly between your app and your private Supabase instance.
- Expense Inbox suggestions are processed and stored on your device; only expenses you choose to save are sent to your database.
- Push notifications go through Expo's push service and Firebase Cloud Messaging.
- Native Android permissions and what each one is used for: [`docs/ANDROID_PERMISSIONS.md`](./docs/ANDROID_PERMISSIONS.md).

---

# 🗺 Roadmap

- [x] Group archiving & automated monthly personal lifecycle
- [x] Push notifications for expense additions and debt settlements
- [x] Category budget limits & live progress bars
- [x] Advanced analytics group filtering
- [ ] Receipt OCR scanning
- [ ] Automated SMS / email bank notification expense reviewer
- [ ] Export monthly summary to PDF / CSV
- [ ] Recurring subscription expense manager

---

# ⭐ Support

If you find MoneyMate useful:
- ⭐ **Star the repository** to support the project
- 🍴 **Fork the repo** to customize it for your household
- 💡 Submit feature requests or bug reports via GitHub Issues

---

Built with ❤️ as an open-source personal finance experiment.
