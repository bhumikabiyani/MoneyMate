# HTTPS invitation links (#44)

WhatsApp only makes `http(s)` links tappable, and Chrome doesn't open a custom
scheme typed into its address bar, so a shared `moneymateapp://invite/<token>`
link didn't work. The app now shares and opens:

```
https://<invite host>/invite#<token>
```

The token is in the fragment (`#…`). Browsers never send it to the web host, so
it doesn't appear in server or CDN logs.

## What the app does

- **Configuration:** `EXPO_PUBLIC_INVITE_LINK_HOST` (a bare hostname such as
  `invite.example.com`) turns the feature on. Builds without it behave as before.
  A value that isn't a bare hostname fails the build.
- **Android App Link:** `app.config.js` adds a verified App Link
  (`autoVerify="true"`) for `https://<host>/invite` on `MainActivity`. Once
  Android verifies the host, the link opens MoneyMate directly, with no app
  chooser and no browser.
- **Opening:** the link goes through the same invitation intent as
  `moneymateapp://invite/<token>`. So it works with the app open, in the
  background, closed or signed out (the invitation waits for sign-in and
  onboarding). Only the configured host is accepted, and only with a valid token
  in the fragment.
- **Sharing:** the shared message uses the https link, built from the token in
  the `moneymateapp://` link that `invite-create` returns. The Edge Function
  doesn't need to change. If it ever returns the https link itself, the app
  accepts that too.

## What the host must serve

Any static host with HTTPS on the exact hostname works (GitHub Pages, Cloudflare
Pages, Netlify). No redirects on either path.

### 1. `/.well-known/assetlinks.json`

Serve it as `Content-Type: application/json`. List every certificate that signs
a build testers install: the EAS keystore for preview APKs (`eas credentials` →
Android → SHA-256) and, for Play builds, the app signing key (Play Console →
Test and release → App integrity → App signing → SHA-256).

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "com.moneymate.app",
    "sha256_cert_fingerprints": ["AA:BB:…:FF"]
  }
}]
```

### 2. `/invite`: the fallback page

People without the app, or on a device where verification hasn't finished, land
here in the browser. The page should:

- Read the token from `location.hash` in the browser. Never send it anywhere: no
  analytics on this page, and no fetch or redirect that carries the token.
- Show an **Open in MoneyMate** button. On Android Chrome the reliable form is an
  intent URL, which opens the app if it's installed and the fallback URL if not:
  `intent://invite/<token>#Intent;scheme=moneymateapp;package=com.moneymate.app;S.browser_fallback_url=<encoded install page>;end`
- Explain how to get the app during the closed beta, and that the
  **invitation code** in the same message also works from Home → Join a space.

## Turning it on

1. Pick the host and publish both files on it.
2. Set `EXPO_PUBLIC_INVITE_LINK_HOST` in the EAS `preview` (and later
   `production`) environment, then make a new build. Intent filters are native,
   so an OTA update can't add them.
3. Check verification on a device:
   - `adb shell pm get-app-links com.moneymate.app` shows the host as `verified`.
   - `adb shell am start -a android.intent.action.VIEW -d "https://<host>/invite#<token>"`
     opens the invitation in MoneyMate.
4. Retest the #44 cases: tap the link in WhatsApp; enter it in Chrome's address
   bar; and test with the app open, in the background, closed, signed out and not
   installed (the fallback page).

iOS (Universal Links: associated domains and `apple-app-site-association`) is not
covered yet.
