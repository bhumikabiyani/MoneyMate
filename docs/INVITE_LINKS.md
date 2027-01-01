# Invitation links (#44)

WhatsApp only makes `http(s)` links tappable, and Chrome won't open a custom
scheme typed into its address bar. So invitations are shared as:

```
Join my MoneyMate space!

https://<invite host>/invite/<token>

Invitation code: ABCD-2345
```

`<invite host>` is a free Firebase Hosting site in the `money-mate-3a330`
project. The app still accepts `moneymateapp://invite/<token>` and links
shared earlier as `https://<invite host>/invite#<token>`.

## What happens when someone taps the link

| Situation | What happens |
|---|---|
| App installed | Android opens MoneyMate directly (verified App Link, no app chooser, no browser). |
| App installed, signed out | The invitation waits through sign-in and onboarding, then opens. |
| App not installed | Firebase Hosting serves a blank page that goes straight to Google Play, with `referrer=invite=<token>`. |
| Installed from that Play page | The first launch reads the token from the Play install referrer and opens the same invitation. |
| Referrer missing | Sideloaded APK, Play opened another way, or Play services unavailable. The person uses the **invitation code** from the message: Home → Join a space. |

Whichever way it arrives, the token only opens the existing invitation review.
The person sees the space, inviter and role and taps **Accept**. Joining goes
through the `invite-accept` Edge Function, which checks the token's hash, expiry,
single use and revocation on the server. Invalid, expired, used and revoked
invitations show their usual messages. The app never adds a member by itself.

The install referrer is read once per install. The phone keeps only a marker
that it was read, never the token. A link that opened the app takes priority
over the referrer.

## Privacy

Unlike the earlier `#<token>` form, the path form sends the token to Firebase
Hosting and on to Google Play. Firebase request logs are visible only to project
members. Tokens are single use, expire after at most 7 days (72 hours by
default), and the database stores only their hashes. The page has
`Referrer-Policy: no-referrer`, `noindex`, `no-store` and a policy that lets it
run only its own script.

## Files

| File | Purpose |
|---|---|
| `firebase.json`, `.firebaserc` | Hosting config for the `invite` target in `money-mate-3a330`. |
| `hosting/invite/.well-known/assetlinks.json` | App Link verification: package and signing certificates. |
| `hosting/invite/invite.html` | The blank redirect page for `/invite` and `/invite/*`. |
| `hosting/invite/privacy/index.html`, `hosting/invite/delete-account/index.html`, `hosting/invite/legal.css` | The privacy policy (`/privacy/`) and account deletion page (`/delete-account/`) that Google Play and the Google sign-in consent screen link to. Static, no scripts. Placeholders marked `[...]` must be filled in before deploying. |
| `src/navigation/inviteLinks.ts` | Builds and parses the links and the referrer. |
| `src/services/installReferrer.ts` | Reads the Play install referrer once. |
| `app.config.js` | Adds the verified App Link when `EXPO_PUBLIC_INVITE_LINK_HOST` is set. |

Firebase Hosting can't copy a path segment into a query string, so the redirect
to Play is done by the page rather than a hosting redirect. If you change the
script in `invite.html`, update the `sha256-…` hash in `firebase.json`. The
tests (`npm run test:config`) fail until they match.

## Signing certificates in assetlinks.json

Android opens links directly only for builds signed with a listed
certificate.

- **EAS builds** (preview and production use the same `MoneyMateProd` keystore):
  `B4:EA:C8:25:…:0C:85`, already listed. To read it again:

  ```bash
  npx eas-cli credentials --platform android
  ```

  Choose the build profile, then **Keystore**, and copy the SHA-256 fingerprint.
- **Google Play App Signing** (once the app is on Play): Play re-signs builds
  with its own key. In Play Console go to **Test and release → App integrity →
  App signing**. Add the **App signing key certificate** SHA-256 as a second
  entry in `sha256_cert_fingerprints`, then deploy hosting again.
- Local builds signed with a debug key aren't listed. On those, links open a
  browser, and the code still works.

## Setting it up

All commands run from the repository root. The Firebase CLI needs Node 20 or
22; `npx` fetches it without a global install.

1. Sign in to Firebase (opens a browser):

   ```bash
   npx -y firebase-tools@16.0.1 login
   ```

2. Create the Hosting site. Free subdomains are a single name followed by
   `.web.app`, such as `moneymate-invite.web.app`:

   ```bash
   npx -y firebase-tools@16.0.1 hosting:sites:create moneymate-invite --project money-mate-3a330
   ```

3. Point the `invite` target at it. This records the site in `.firebaserc`;
   commit that change:

   ```bash
   npx -y firebase-tools@16.0.1 target:apply hosting invite moneymate-invite --project money-mate-3a330
   ```

4. Deploy:

   ```bash
   npx -y firebase-tools@16.0.1 deploy --only hosting:invite --project money-mate-3a330
   ```

5. Check the verification file and the redirect page:

   ```bash
   curl -si https://moneymate-invite.web.app/.well-known/assetlinks.json | head -20
   ```

   ```bash
   curl -si https://moneymate-invite.web.app/invite/test | grep -iE "^HTTP|content-security"
   ```

   Google's checker should report the statement as valid:

   ```bash
   curl -s "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://moneymate-invite.web.app&relation=delegate_permission/common.handle_all_urls"
   ```

6. Tell the app the host, for the preview builds and later production:

   ```bash
   npx eas-cli env:create --environment preview --name EXPO_PUBLIC_INVITE_LINK_HOST --value moneymate-invite.web.app --visibility plaintext
   ```

7. Build. Intent filters are native, so an OTA update can't add them:

   ```bash
   npx eas-cli build --platform android --profile preview
   ```

8. After installing, check verification on the phone:

   ```bash
   adb shell pm verify-app-links --re-verify com.moneymate.app
   ```

   ```bash
   adb shell pm get-app-links com.moneymate.app
   ```

   The host should show `verified`. Then open a real invitation link:

   ```bash
   adb shell am start -a android.intent.action.VIEW -d "https://moneymate-invite.web.app/invite/<token>"
   ```

## Testing the install referrer before Play

Play only passes a referrer for installs from Play, so the deferred part can
only be tested once the app is on Play, at least on an internal testing track.
Until then the redirect lands on Play's "not found" page.

Once it's on a track, testers who are signed in to Play can test the referrer:

1. Uninstall MoneyMate.
2. Open an invitation link.
3. Install from the Play page.
4. Open the app and sign in. The invitation review should appear.

## Test checklist

- App installed: open, background, closed, signed out (link opens the review).
- App not installed: lands on the Play listing; after install, review appears.
- Second launch after an install from a link: no repeated review.
- WhatsApp: the link is tappable and opens the app.
- Chrome address bar: the link opens the app or Play.
- Invalid, expired, used and revoked links show the right message.
- `pm get-app-links` shows the host as `verified`.

iOS (Universal Links and `apple-app-site-association`) isn't covered yet.
