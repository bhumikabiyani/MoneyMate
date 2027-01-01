// Tests for the local debug-signing config plugin (issue #8).
// Run: npm run test:signing
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/withMoneyMateDebugSigning.js');
const { applyDebugSigning, MARKER } = plugin;
const appJson = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo;

// The signing section of React Native 0.86's app/build.gradle template, as Expo prebuild generates it.
const TEMPLATE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
        }
    }
}
`;

describe('dedicated local debug signing', () => {
  test('registered in app.json (survives expo prebuild)', () => {
    assert.ok(appJson.plugins.includes('./plugins/withMoneyMateDebugSigning'));
  });

  test('debug signing reads the dedicated key from Gradle properties', () => {
    const out = applyDebugSigning(TEMPLATE);
    for (const prop of ['MONEYMATE_DEBUG_STORE_FILE', 'MONEYMATE_DEBUG_STORE_PASSWORD', 'MONEYMATE_DEBUG_KEY_ALIAS', 'MONEYMATE_DEBUG_KEY_PASSWORD']) {
      assert.ok(out.includes(`findProperty('${prop}')`), prop);
    }
    assert.ok(out.includes(MARKER));
  });

  test('packaging a locally signed APK without the dedicated key fails (no shared-key fallback); EAS builds untouched', () => {
    const out = applyDebugSigning(TEMPLATE);
    assert.match(out, /gradle\.taskGraph\.whenReady/);
    assert.match(out, /throw new GradleException\(/);
    assert.match(out, /System\.getenv\('EAS_BUILD'\) == 'true'\) return/);
    assert.match(out, /t\.name\.startsWith\('package'\)/, 'only packaging is guarded, so configuration and other tasks still work');
    assert.match(out, /file\(storePath\)\.exists\(\)/, 'a missing keystore file is caught too');
  });

  test('idempotent, and refuses a template it does not recognise', () => {
    const once = applyDebugSigning(TEMPLATE);
    assert.equal(applyDebugSigning(once), once);
    assert.throws(() => applyDebugSigning(TEMPLATE.replace("keyAlias 'androiddebugkey'", "keyAlias 'other'")), /no longer matches/);
  });

  test('no secrets in the plugin or app config', () => {
    const src = readFileSync(new URL('../plugins/withMoneyMateDebugSigning.js', import.meta.url), 'utf8');
    assert.ok(!/MONEYMATE_DEBUG_STORE_PASSWORD\s*=\s*\S/.test(src));
    assert.ok(!/\.keystore['"]?\s*$/m.test(JSON.stringify(appJson)));
  });
});
