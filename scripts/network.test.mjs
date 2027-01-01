// Request time limits: a request on a dead mobile connection must fail, not hang.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fetchWithTimeout, RequestTimeoutError, REQUEST_TIMEOUT_MS } from '../src/services/requestTimeout.ts';

const require = createRequire(import.meta.url);
const { addNetworkTimeouts } = require('../plugins/withNetworkTimeouts.js');

// A fetch that never answers unless its signal aborts, like a dead connection.
function deadConnection() {
  const calls = [];
  const fetchImpl = (input, init) => new Promise((_, reject) => {
    calls.push({ input, init });
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
  });
  return { calls, fetchImpl };
}

describe('request time limit', () => {
  test('the default is 30 seconds, above the native 20 s idle limit', () => {
    assert.equal(REQUEST_TIMEOUT_MS, 30_000);
  });

  test('a request that never answers fails with a timeout error', async () => {
    const { fetchImpl } = deadConnection();
    const started = Date.now();
    await assert.rejects(fetchWithTimeout(fetchImpl, 30)('https://x/rest/v1/spaces'), (error) => {
      assert.ok(error instanceof RequestTimeoutError);
      assert.equal(error.name, 'RequestTimeoutError');
      return true;
    });
    assert.ok(Date.now() - started < 1000);
  });

  test('answers and errors pass through unchanged, and the timer is cleared', async () => {
    const response = { ok: true, status: 200 };
    assert.equal(await fetchWithTimeout(async () => response, 20)('https://x'), response);
    const failure = new TypeError('Network request failed');
    await assert.rejects(fetchWithTimeout(async () => { throw failure; }, 20)('https://x'), (e) => e === failure);
    const sync = new Error('bad input');
    assert.throws(() => fetchWithTimeout(() => { throw sync; }, 20)('https://x'), (e) => e === sync);
    // A settled request leaves no timer behind that could fire later.
    let aborted = false;
    await fetchWithTimeout(async (_, init) => { init.signal.addEventListener('abort', () => { aborted = true; }); return response; }, 10)('https://x');
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(aborted, false);
  });

  test("the caller's own signal still cancels, with its own error", async () => {
    const { fetchImpl, calls } = deadConnection();
    const caller = new AbortController();
    const request = fetchWithTimeout(fetchImpl, 5_000)('https://x/functions/v1/invite-accept', { method: 'POST', signal: caller.signal, headers: { a: '1' } });
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(calls[0].init.headers, { a: '1' });
    assert.notEqual(calls[0].init.signal, caller.signal);
    caller.abort();
    await assert.rejects(request, (error) => error.name === 'AbortError');

    const already = new AbortController();
    already.abort();
    let seen;
    await fetchWithTimeout(async (_, init) => { seen = init.signal; return {}; }, 20)('https://x', { signal: already.signal });
    assert.equal(seen, already.signal);
  });

  test('every Supabase client and the Gmail cleanup use the time limit', () => {
    const client = readFileSync(new URL('../src/services/supabase.ts', import.meta.url), 'utf8');
    assert.equal(client.match(/createClient</g).length, 2);
    assert.equal(client.match(/global: \{ fetch: timedFetch \}/g).length, 2);
    const gmail = readFileSync(new URL('../src/services/legacyGmailCleanupRunner.ts', import.meta.url), 'utf8');
    assert.match(gmail, /fetch: \(url, init\) => timedFetch\(/);
    // Nothing else in the app calls fetch directly.
    const { execSync } = require('node:child_process');
    const direct = execSync("grep -rnE '(^|[^A-Za-z_.])fetch\\(' src || true", { encoding: 'utf8' })
      .split('\n').filter(Boolean).filter((line) => !/requestTimeout\.ts|legacyGmailCleanupRunner\.ts|useSpaceRead\.ts|\/\/|\*/.test(line));
    assert.deepEqual(direct, []);
  });
});

describe('native network timeouts plugin', () => {
  const template = `class MainApplication : Application(), ReactApplication {
  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}`;

  test('sets connect, read and write limits before React starts, once', () => {
    const once = addNetworkTimeouts(template);
    assert.match(once, /super\.onCreate\(\)\n    \/\/ MoneyMate: network timeouts[\s\S]*readTimeout\(20, [^)]*SECONDS\)[\s\S]*\}\n    loadReactNative/);
    assert.match(once, /connectTimeout\(15, /);
    assert.match(once, /writeTimeout\(20, /);
    assert.match(once, /createClientBuilder\(this\)/);
    assert.equal(addNetworkTimeouts(once), once);
  });

  test('fails the build instead of silently skipping an unknown template', () => {
    assert.throws(() => addNetworkTimeouts('class MainApplication {}'), /onCreate\(\) not found/);
  });

  test('is enabled in app.json', () => {
    const plugins = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo.plugins;
    assert.ok(plugins.includes('./plugins/withNetworkTimeouts'));
  });
});
