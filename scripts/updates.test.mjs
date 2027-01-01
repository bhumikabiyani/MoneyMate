// Over-the-air updates: the in-app check, and the checks before publishing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { createUpdateCheck, UPDATE_CHECK_INTERVAL_MS, UPDATE_OPEN_INTERVAL_MS, versionLabel } from '../src/services/appUpdates.ts';
import { checkoutProblem, nextVersion, parseOptions, readFingerprint, updateArgs } from './publish-update.mjs';

const require = createRequire(import.meta.url);
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function source(over = {}) {
  const calls = [];
  return {
    calls,
    isEnabled: true,
    checkForUpdateAsync: async () => { calls.push('check'); return { isAvailable: true }; },
    fetchUpdateAsync: async () => { calls.push('fetch'); },
    ...over,
  };
}

describe('in-app update check', () => {
  test('waits out the interval after the start, then downloads what it finds', async () => {
    let now = 0;
    const updates = source();
    const check = createUpdateCheck(updates, () => now);
    await check();
    now = UPDATE_CHECK_INTERVAL_MS - 1;
    await check();
    assert.deepEqual(updates.calls, []);
    now += 1;
    await check();
    assert.deepEqual(updates.calls, ['check', 'fetch']);
    await check();
    assert.equal(updates.calls.length, 2, 'not again right away');
  });

  test('opening the app again looks even when its process never stopped', async () => {
    let now = 0;
    const updates = source({ checkForUpdateAsync: async () => { updates.calls.push('check'); return { isAvailable: false }; } });
    const check = createUpdateCheck(updates, () => now);
    await check(UPDATE_OPEN_INTERVAL_MS);
    assert.deepEqual(updates.calls, [], 'expo-updates has just looked');
    for (let opened = 1; opened <= 3; opened++) {
      now += 2 * 60_000; // swiped away and opened again every two minutes
      await check(UPDATE_OPEN_INTERVAL_MS);
      assert.equal(updates.calls.length, opened);
    }
    // One clock for the process: a screen must not make its own.
    const component = read('src/components/AppUpdate.tsx');
    assert.match(component, /^const checkForUpdate = createUpdateCheck\(Updates\);$/m);
    assert.match(component, /void checkForUpdate\(UPDATE_OPEN_INTERVAL_MS\);/);
  });

  test('downloads nothing when there is nothing new, and follows a rollback', async () => {
    for (const [result, expected] of [
      [{ isAvailable: false }, []],
      [{ isAvailable: false, isRollBackToEmbedded: true }, ['fetch']],
    ]) {
      const updates = source({ checkForUpdateAsync: async () => result });
      await createUpdateCheck(updates)(-1);
      assert.deepEqual(updates.calls, expected);
    }
  });

  test('a failure stays quiet and the next check tries again', async () => {
    let attempts = 0;
    const check = createUpdateCheck(source({ checkForUpdateAsync: async () => { attempts += 1; throw new Error('offline'); } }));
    await check(-1);
    await check(-1);
    assert.equal(attempts, 2);
  });

  test('never overlaps, and does nothing where updates are off', async () => {
    let release;
    let checks = 0;
    const check = createUpdateCheck(source({ checkForUpdateAsync: () => { checks += 1; return new Promise((resolve) => { release = resolve; }); } }));
    const first = check(-1);
    await check(-1);
    assert.equal(checks, 1);
    release({ isAvailable: false });
    await first;
    const off = source({ isEnabled: false });
    await createUpdateCheck(off)(-1);
    assert.deepEqual(off.calls, []);
  });

  test('only a tap restarts the app', () => {
    const component = read('src/components/AppUpdate.tsx');
    assert.equal(component.match(/reloadAsync\(/g).length, 1);
    assert.match(component, /onPress=\{\(\) => \{ void restart\(\); \}\}/);
    assert.doesNotMatch(read('src/services/appUpdates.ts'), /reloadAsync/);
  });

  test('the version names the running update, not the built-in code', () => {
    const id = '0f3c9a1e-1111-4222-8333-444455556666';
    assert.equal(versionLabel('1.0.0', { version: '1.0.0.2', id, isEmbeddedLaunch: false }), 'Version 1.0.0.2');
    assert.equal(versionLabel('1.0.0', { id, isEmbeddedLaunch: false }), 'Version 1.0.0 · update 0f3c9a1e');
    assert.equal(versionLabel('1.0.0', { version: '1.0.0.2', id, isEmbeddedLaunch: true }), 'Version 1.0.0');
    assert.equal(versionLabel('1.0.0', { id: null, isEmbeddedLaunch: false }), 'Version 1.0.0');
  });
});

describe('publishing an update', () => {
  test('needs a known channel, a message and a sensible rollout', () => {
    assert.deepEqual(parseOptions(['preview', '-m', ' Fix totals ']), { channel: 'preview', message: 'Fix totals', rollout: undefined, check: false });
    assert.equal(parseOptions(['production', '--check']).check, true);
    for (const argv of [[], ['staging', '-m', 'x'], ['preview'], ['preview', '-m', ' '], ['preview', 'loose', 'words'],
      ['production', '-m', 'x', '--rollout', '0'], ['production', '-m', 'x', '--rollout', '101'], ['production', '-m', 'x', '--rollout', 'ten']]) {
      assert.throws(() => parseOptions(argv), argv.join(' '));
    }
  });

  test('refuses a checkout that would publish the wrong thing, or reach nobody', () => {
    const good = { channel: 'production', dirty: false, merged: true, hasGoogleServices: true, dependenciesMatch: true };
    assert.equal(checkoutProblem(good), null);
    assert.match(checkoutProblem({ ...good, dirty: true }), /uncommitted/);
    assert.match(checkoutProblem({ ...good, merged: false }), /Merge it/);
    assert.equal(checkoutProblem({ ...good, channel: 'preview', merged: false }), null, 'preview can test a branch');
    assert.match(checkoutProblem({ ...good, hasGoogleServices: false }), /google-services/);
    assert.match(checkoutProblem({ ...good, dependenciesMatch: false }), /npm ci/);
  });

  test('numbers updates on from the highest one of the same app version', () => {
    assert.equal(nextVersion('1.0.0', []), '1.0.0.1');
    assert.equal(nextVersion('1.0.0', ['"Custom split: fill in the remaining amounts" (1 hour ago by x)']), '1.0.0.2');
    assert.equal(nextVersion('1.0.0', ['"1.0.0.10: b" (now by x)', '"1.0.0.9: a" (now by x)', '"Older" (now by x)']), '1.0.0.11');
    assert.equal(nextVersion('1.0.0', ['"1.0.0.3: a"', 'Republish "1.0.0.2: b"']), '1.0.0.4');
    assert.equal(nextVersion('1.1.0', ['"1.0.0.3: a"', '"11.1.0.7: c"', '"Older"']), '1.1.0.1');
  });

  test('uses the channel’s own environment', () => {
    const args = updateArgs({ channel: 'production', message: 'x', rollout: '10' }).join(' ');
    assert.match(args, /--channel production --environment production --platform android/);
    assert.match(args, /--rollout-percentage 10/);
    assert.doesNotMatch(updateArgs({ channel: 'preview', message: 'x' }).join(' '), /rollout/);
  });

  test('reads the project fingerprint after the notice, not a source’s', () => {
    const json = { sources: [{ hash: 'b'.repeat(40) }], hash: 'a'.repeat(40) };
    assert.equal(readFingerprint(`Environment variables loaded {x}\n${JSON.stringify(json)}`), 'a'.repeat(40));
    assert.throws(() => readFingerprint('nothing here'));
  });

  test('npm scripts and .gitignore are not native changes', () => {
    const { sourceSkips } = require('../fingerprint.config.js');
    for (const skip of ['PackageJsonScriptsAll', 'GitIgnore']) assert.ok(sourceSkips.includes(skip), skip);
  });
});
