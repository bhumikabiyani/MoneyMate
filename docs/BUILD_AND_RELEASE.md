# Building and releasing MoneyMate (Android)

Commands are for **EAS CLI 28** (`npx eas-cli@latest --version`). Nothing here runs
automatically; builds and updates use your EAS quota.

## 1. One-time setup

| Resource | What MoneyMate needs | Status in this repo |
|---|---|---|
| Expo / EAS project | `@sujalvj/moneymate-app`, linked via `extra.eas.projectId` (separate from any other app's project) | Linked |
| EAS Update URL | `updates.url = https://u.expo.dev/<projectId>` | Set |
| App identity | Android package and iOS bundle id `com.moneymate.app`, link scheme `moneymateapp` | Set |
| Supabase | A MoneyMate-only project (URL + anon key) | Configure per environment (below) |
| Firebase | A MoneyMate Firebase project with an Android app for the package in `app.json` | `google-services.json` is gitignored; provide it per environment |

The project is already linked in `app.json`. On a new machine:

```bash
npm install -g eas-cli          # or prefix commands with: npx eas-cli@latest
eas login                       # the account that owns @sujalvj/moneymate-app
eas project:info                # should print @sujalvj/moneymate-app and the projectId in app.json
```

Never reuse another app's project ID, update URL, channels or credentials. If you
fork MoneyMate, change `owner`, `slug`, the package / bundle ids and `scheme`, then run
`eas init` and `eas update:configure` for your own project.

### Environment variables (EAS environments: development, preview, production)

`EXPO_PUBLIC_*` values are compiled into the JavaScript bundle (they are not secret
on the device, but keep them out of git):

```bash
eas env:set --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value <url> --visibility plaintext
eas env:set --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon-key> --visibility sensitive
eas env:set --environment preview --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
```

Repeat for `production` (and `development`) with that environment's values.
`app.config.js` uses `GOOGLE_SERVICES_JSON` for builds; locally the root
`google-services.json` is used. To work locally with an environment's values:
`eas env:pull --environment development`.

Each build profile in `eas.json` maps to one channel and one environment:

| Profile | Output | Channel | Environment |
|---|---|---|---|
| `development` | APK with dev client (`expo-dev-client`) | `development` | `development` |
| `preview` | Installable APK (internal distribution) | `preview` | `preview` |
| `production` | Android App Bundle (`.aab`) for Google Play | `production` | `production` |

### Local Android builds (no EAS)

`npx expo run:android` (or `npx expo prebuild -p android` then `./gradlew :app:assembleDebug`
in `android/`) needs the Android SDK, NDK 27.0 and **JDK 17** (React Native 0.86's
toolchain). Newer JDKs such as Android Studio's bundled Java 25 fail in the native
CMake configure step. Example: `export JAVA_HOME=$(/usr/libexec/java_home -v 17)` or
Homebrew's `openjdk@17`. A placeholder `google-services.json` (copy of
`google-services.json.example`) is enough to build; push needs a real one.

## 2. First preview APK

```bash
eas build --platform android --profile preview
```

Install the APK from the link EAS prints (allow installs from that source). This build
embeds its JS bundle and listens to the `preview` channel for updates whose runtime
version matches its native fingerprint.

## 3. Preview OTA update

```bash
npm run update:preview -- --check                       # every check, publishes nothing
npm run update:preview -- -m "Describe the change"
```

`scripts/publish-update.mjs` runs `eas update` only when the update can reach someone.
It stops if there are uncommitted changes, `google-services.json` is missing (the
fingerprint would be wrong), `node_modules` is out of date, or no build on the channel
has the same fingerprint. It lists the builds the update reaches. It ignores your local
`.env`; values come from the EAS environment only.

### What people see

- The app looks for an update each time it is opened, and when it returns to the front
  after at least 15 minutes. It downloads in the background.
- Once downloaded, Home shows **Update ready** with a Restart button. The app never
  restarts by itself, so nobody loses a half-typed expense.
- Without a tap, the update starts with the next new process. Swiping the app away often
  doesn't end the process, because the Inbox's notification listener keeps it running;
  **Force stop** in Android's settings does.
- The end of Account shows `Version 1.0.0` for the code inside the APK, and `Version 1.0.0.2`
  for the second update published for 1.0.0. The command picks the next number and puts it
  at the start of the update's message, so `eas update:list --all` shows which one it is.
  Preview and production share the numbers, so a channel can skip some. Android and Google
  Play always show 1.0.0.
- Don't change `version` in `app.json` for an update: it is part of the fingerprint.
  Raise it for a new build; the numbers then start again at 1.

Development builds and Expo Go don't receive updates.

## 4. Production

```bash
eas build --platform android --profile production      # .aab; versionCode auto-incremented remotely
npm run update:production -- -m "..."
npm run update:production -- -m "..." --rollout 10     # staged rollout: 10% of users first
```

A production update must already be merged into `main`.

Submitting to Google Play is a separate, manual step (`eas submit` is not configured).

## 5. Runtime version (fingerprint) compatibility

`runtimeVersion.policy = fingerprint`: the runtime version is a hash of everything
native (dependencies with native code, config plugins, `app.json` native settings,
`android/` changes, the `modules/expense-inbox` native code). An update is delivered
only to builds with the **same** fingerprint. Check before publishing:

```bash
eas fingerprint:compare --build-id <build-id>   # current project vs that build
```

If they differ, the update would not reach that build: make a new build instead.

`fingerprint.config.js` leaves the npm scripts and `.gitignore` out of the fingerprint:
they don't change the native app. Changing that file changes the fingerprint.
`EXPO_PUBLIC_INVITE_LINK_HOST` is part of the fingerprint, because it sets the Android
link filter: changing it needs a new build.

### OTA is enough for

JS/TS changes (screens, services, parsing, styles), images and other assets bundled
by Metro, `EXPO_PUBLIC_*` value changes for that environment (except
`EXPO_PUBLIC_INVITE_LINK_HOST`).

### A new native build is required for

Adding/removing/upgrading packages with native code (e.g. any `expo-*` module,
`react-native-*`), Expo SDK upgrades, changes to `modules/expense-inbox` (Kotlin),
config plugins, permissions, the URL scheme, splash, icons, package name, Firebase
config, backup settings, or anything else under `expo.android` / `plugins` in
`app.json`. Fingerprint changes enforce this.

## 6. Test an update before releasing it

1. Build (or reuse) a **preview** APK from the same commit as production.
2. Publish the change to `preview` and verify it on a device (open, **Restart**, check the version in Account).
3. Publish the **same commit** to `production` with `npm run update:production`
   (don't republish the preview bundle to production: it contains preview's
   `EXPO_PUBLIC_*` values). Prefer a staged rollout.

## 7. Rollback

```bash
eas update:list --branch production                 # find the bad group id
eas update:rollback <group-id>                       # republishes the previous update,
                                                     # or the build's embedded bundle if none
# or put a specific earlier update back:
eas update:republish --group <good-group-id> --destination-channel production -m "Roll back"
```

A rollback only affects JS. A bad native build needs a new build.
