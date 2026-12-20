// Regression tests for Expo / EAS / Android build configuration (Step 5).
// Run: npm run test:config
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const appJson = JSON.parse(read('app.json')).expo;
const eas = JSON.parse(read('eas.json'));
const pkg = JSON.parse(read('package.json'));
const pluginNames = appJson.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
const { APP_SCHEME } = await import('../src/navigation/deepLinks.ts');
const { brand, fontFamily } = await import('../src/theme/tokens.ts');

describe('Expo app config', () => {
  test('OTA: fingerprint runtime, expo-updates installed, update URL (if set) belongs to this project', () => {
    assert.deepEqual(appJson.runtimeVersion, { policy: 'fingerprint' });
    assert.ok(pkg.dependencies['expo-updates']);
    const projectId = appJson.extra?.eas?.projectId;
    assert.match(projectId, /^[0-9a-f-]{36}$/);
    assert.equal(appJson.updates?.url, `https://u.expo.dev/${projectId}`, "update URL must be derived from MoneyMate's own project id");
  });

  test('app identity: one id for Android and iOS, matching the Firebase placeholder; own slug', () => {
    assert.equal(appJson.android.package, 'com.moneymate.app');
    assert.equal(appJson.ios.bundleIdentifier, appJson.android.package);
    const example = JSON.parse(read('google-services.json.example'));
    assert.equal(example.client[0].client_info.android_client_info.package_name, appJson.android.package);
    assert.match(example.project_info.project_id, /^YOUR_/, 'placeholder only, no real Firebase project');
    assert.equal(appJson.slug, 'moneymate-app');
    assert.notEqual(appJson.slug, 'moneymate', 'must not resolve to another project under the same account');
    assert.ok(appJson.owner, 'owner set explicitly so EAS never guesses the account');
  });

  test('splash: configured through expo-splash-screen (SDK 57), appearance preserved', () => {
    assert.equal(appJson.splash, undefined, 'top-level splash is rejected by SDK 57');
    const [, opts] = appJson.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen');
    assert.equal(opts.image, './assets/splash-icon.png');
    assert.equal(opts.backgroundColor, '#0B2B33');
    assert.equal(opts.resizeMode, 'contain');
    assert.ok(fs.existsSync(path.join(ROOT, opts.image)));
  });

  test('deep links: registered scheme equals the scheme used by the code', () => {
    assert.equal(appJson.scheme, APP_SCHEME);
  });

  test('notifications use the MoneyMate icon and accent; the widget bundles the fonts it names', () => {
    const options = (name) => appJson.plugins.find((p) => Array.isArray(p) && p[0] === name)[1];
    const push = options('expo-notifications');
    assert.equal(push.color, brand.notification);
    const png = fs.readFileSync(path.join(ROOT, push.icon));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [96, 96, 6], '96 px with transparency');
    const { fonts } = options('react-native-android-widget');
    for (const font of fonts) assert.ok(fs.existsSync(path.join(ROOT, font)), font);
    const bundled = fonts.map((font) => path.basename(font, '.ttf'));
    const layouts = read('src/widgets/widgetLayouts.tsx') + read('src/widgets/inboxWidgetLayouts.tsx');
    const used = [...layouts.matchAll(/fontFamily\.(\w+)/g)].map((m) => fontFamily[m[1]]);
    for (const name of new Set(used)) assert.ok(bundled.includes(name), name);
  });

  test('Android privacy: unused permissions blocked, backups off', () => {
    for (const p of ['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE']) {
      assert.ok(appJson.android.blockedPermissions.includes(`android.permission.${p}`), p);
    }
    // Needed by retained features: must not be blocked
    for (const p of ['POST_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED', 'INTERNET', 'VIBRATE', 'BIND_NOTIFICATION_LISTENER_SERVICE']) {
      assert.ok(!appJson.android.blockedPermissions.includes(`android.permission.${p}`), p);
    }
    assert.equal(appJson.android.allowBackup, false);
    assert.ok(pluginNames.includes('./plugins/withNoBackup'));
  });

  test('withNoBackup plugin writes the rules and manifest attributes', async () => {
    const { compileModsAsync } = require('expo/config-plugins');
    const withNoBackup = require(path.join(ROOT, 'plugins/withNoBackup.js'));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nobackup-'));
    fs.mkdirSync(path.join(tmp, 'android', 'app', 'src', 'main'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:name=".MainApplication"/></manifest>');
    let config = withNoBackup({ name: 'x', slug: 'x', _internal: { projectRoot: tmp } });
    config = await compileModsAsync(config, { projectRoot: tmp, platforms: ['android'], introspect: false, assertMissingModProviders: false });
    const rules = fs.readFileSync(path.join(tmp, 'android/app/src/main/res/xml/data_extraction_rules.xml'), 'utf8');
    assert.match(rules, /<cloud-backup>[\s\S]*domain="database"[\s\S]*<device-transfer>[\s\S]*domain="file"/);
    const manifest = fs.readFileSync(path.join(tmp, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    assert.match(manifest, /android:allowBackup="false"/);
    assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
    assert.match(manifest, /android:fullBackupContent="@xml\/full_backup_content"/);
  });

  test('Firebase config: gitignored, overridable from an EAS file variable', () => {
    assert.match(read('.gitignore'), /^google-services\.json$/m);
    assert.match(read('.gitignore'), /^\.env$/m);
    const appConfig = require(path.join(ROOT, 'app.config.js'));
    const base = { android: { package: 'x', googleServicesFile: './google-services.json' } };
    assert.equal(appConfig({ config: base }).android.googleServicesFile, './google-services.json');
    process.env.GOOGLE_SERVICES_JSON = '/tmp/eas/google-services.json';
    try {
      assert.equal(appConfig({ config: base }).android.googleServicesFile, '/tmp/eas/google-services.json');
      assert.equal(appConfig({ config: base }).android.package, 'x', 'other settings untouched');
    } finally {
      delete process.env.GOOGLE_SERVICES_JSON;
    }
  });
});

describe('https invitation links (#44)', () => {
  const appConfig = require(path.join(ROOT, 'app.config.js'));
  const base = { android: { package: 'x' } };
  const withHost = (value, run) => {
    process.env.EXPO_PUBLIC_INVITE_LINK_HOST = value;
    try { return run(); } finally { delete process.env.EXPO_PUBLIC_INVITE_LINK_HOST; }
  };

  test('no host: no App Link filter, so builds stay as they were', () => {
    assert.equal(appConfig({ config: base }).android.intentFilters, undefined);
  });

  test('a host adds one verified App Link for /invite on that host', () => {
    const filters = withHost('Invite.Example.com', () => appConfig({ config: base }).android.intentFilters);
    assert.deepEqual(filters, [{ action: 'VIEW', autoVerify: true,
      data: [{ scheme: 'https', host: 'invite.example.com', path: '/invite' }], category: ['BROWSABLE', 'DEFAULT'] }]);
  });

  test('a mistyped host fails the build, and the config and app agree on what is valid', async () => {
    const { normalizeInviteHost } = await import('../src/navigation/inviteLinks.ts');
    for (const value of ['invite.example.com', 'a.b.co', 'https://invite.example.com', 'invite.example.com/x', 'localhost', 'x.example.com:1']) {
      let app; let config;
      try { app = normalizeInviteHost(value); } catch { app = 'invalid'; }
      try { config = withHost(value, () => appConfig({ config: base }).android.intentFilters[0].data[0].host); } catch { config = 'invalid'; }
      assert.equal(config, app, value);
    }
  });
});

describe('EAS build profiles', () => {
  const b = eas.build;
  test('each profile has its own channel and EAS environment', () => {
    assert.deepEqual(
      Object.fromEntries(Object.entries(b).map(([k, v]) => [k, [v.channel, v.environment]])),
      { development: ['development', 'development'], preview: ['preview', 'preview'], production: ['production', 'production'] }
    );
  });
  test('outputs: dev client APK, installable preview APK, production App Bundle', () => {
    assert.equal(b.development.developmentClient, true);
    assert.ok(pkg.dependencies['expo-dev-client'], 'developmentClient needs expo-dev-client');
    assert.equal(b.preview.android.buildType, 'apk');
    assert.equal(b.preview.distribution, 'internal');
    assert.equal(b.production.android.buildType, 'app-bundle');
  });
  test('no auto-submit to Google Play is configured', () => {
    assert.deepEqual(eas.submit?.production ?? {}, {});
  });
});
