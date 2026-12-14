// Tests for issue #8 (sign-in UI logic, navigation guards, auth links, widget
// lockdown and isolation of the v1 data layer). Screen logic lives in plain
// modules (signInController, authRoutes, theme) so it runs in Node without a renderer.
// All emails and codes are synthetic.
//
// Run: npm run test:authui
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { store as asyncStore } from './test-support/stubs/asyncStorage.mjs';
import { widgetUpdates } from './test-support/stubs/androidWidget.mjs';

const { routeForAuth, navigationKeyFor } = await import('../src/navigation/authRoutes.ts');
const { createSignInController, signInErrorMessage, signedOutNotice } = await import('../src/screens/auth/signInController.ts');
const { authTheme } = await import('../src/theme/authTheme.ts');
const { useUser } = await import('../src/hooks/useUser.tsx');
const widget = await import('../src/widgets/GroupBalanceWidget.tsx');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const deferred = () => { let resolve; const promise = new Promise((r) => (resolve = r)); return { promise, resolve }; };
const tick = () => new Promise((r) => setImmediate(r));

const loading = { status: 'loading' };
const out = (reason = 'none') => ({ status: 'signedOut', reason });
const signedIn = (userId = 'u-alice', offline = false) => ({ status: 'signedIn', userId, email: 'alice@example.test', offline });

// ==================================================================
describe('navigation guard', () => {
  test('restoring renders neither the sign-in nor the signed-in tree (no flash)', () => {
    assert.equal(routeForAuth(loading), 'restoring');
  });

  test('signed-out states show only the sign-in tree', () => {
    for (const reason of ['none', 'signedOut', 'expired', 'revoked']) assert.equal(routeForAuth(out(reason)), 'signedOut');
  });

  test('signed in (online or offline) shows the signed-in tree; a state without a user id never does', () => {
    assert.equal(routeForAuth(signedIn()), 'signedIn');
    assert.equal(routeForAuth(signedIn('u-alice', true)), 'signedIn');
    assert.equal(routeForAuth({ status: 'signedIn', userId: '', email: null, offline: false }), 'signedOut');
  });

  test('the navigation tree is remounted for every account change', () => {
    assert.equal(navigationKeyFor(signedIn('u-alice')), 'user:u-alice');
    assert.notEqual(navigationKeyFor(signedIn('u-alice')), navigationKeyFor(signedIn('u-bob')));
    assert.equal(navigationKeyFor(signedIn('u-alice', true)), navigationKeyFor(signedIn('u-alice')), 'going offline keeps the screen');
    assert.equal(navigationKeyFor(out('expired')), 'signedOut');
  });
});

// ==================================================================
describe('no auth callback URLs', () => {
  // Google sign-in exchanges an ID token without an auth redirect, so no URL
  // can carry a session or a code into it (PKCE stays on: a stray email link could
  // only ever contain a one-time code that needs this device's verifier).
  const read = (f) => readFileSync(resolve(ROOT, f), 'utf8');

  test('the auth layer never reads sessions from URLs or exchanges link codes', () => {
    for (const f of ['src/services/auth.ts', 'src/hooks/useAuth.tsx', 'src/navigation/AppNavigator.tsx', 'App.tsx']) {
      const src = read(f);
      assert.ok(!/exchangeCodeForSession|getSessionFromUrl|setSession\(|Linking\./.test(src), f);
    }
    const client = read('src/services/supabase.ts');
    assert.match(client, /detectSessionInUrl: false/);
    assert.match(client, /flowType: 'pkce'/);
  });

  test('no auth-link parser remains', () => {
    assert.equal(existsSync(resolve(ROOT, 'src/navigation/authLinks.ts')), false);
  });
});

// ==================================================================
describe('Google sign-in screen logic', () => {
  test('a tap signs in; repeated taps while the picker is open are ignored', async () => {
    const d = deferred();
    let calls = 0;
    const c = createSignInController({ signIn: () => (calls++, d.promise) });
    const first = c.press();
    assert.equal(c.state.busy, true);
    assert.equal(await c.press(), false);
    assert.equal(await c.press(), false);
    d.resolve({ ok: true, value: { userId: 'u-1' } });
    assert.equal(await first, true);
    assert.equal(calls, 1);
    assert.equal(c.state.busy, false);
  });

  test('cancelling the picker shows nothing and allows another try', async () => {
    const results = [{ ok: false, error: 'cancelled' }, { ok: true, value: { userId: 'u-1' } }];
    const c = createSignInController({ signIn: async () => results.shift() });
    assert.equal(await c.press(), false);
    assert.equal(c.state.error, null);
    assert.equal(await c.press(), true);
  });

  test('failures show a specific message; offline is flagged; a thrown error is not a stuck spinner', async () => {
    const results = [
      { ok: false, error: 'network' },
      { ok: false, error: 'unsupportedDevice' },
      { ok: false, error: 'configuration' },
      { ok: false, error: 'invalidToken' },
      { ok: false, error: 'rateLimited', retryAfterSeconds: 30 },
    ];
    const c = createSignInController({ signIn: async () => { if (!results.length) throw new Error('boom'); return results.shift(); } });
    await c.press();
    assert.equal(c.state.offline, true);
    assert.match(c.state.error, /offline/);
    await c.press();
    assert.match(c.state.error, /isn't available on this device/);
    assert.equal(c.state.offline, false);
    await c.press();
    assert.match(c.state.error, /set up correctly/);
    await c.press();
    assert.match(c.state.error, /couldn't verify/);
    await c.press();
    assert.equal(c.state.error, 'Too many attempts. Try again in 30 seconds.');
    await c.press();
    assert.equal(c.state.error, signInErrorMessage('unknown'));
    assert.equal(c.state.busy, false);
    c.dismissError();
    assert.equal(c.state.error, null);
  });
});

// ==================================================================
describe('messages', () => {
  test('every error kind has a short, specific message', () => {
    const kinds = ['unsupportedDevice', 'noGoogleAccount', 'googleFailed', 'configuration', 'invalidToken', 'rateLimited', 'network', 'unavailable', 'signupDisabled', 'notConfigured', 'alreadySignedIn', 'sessionInvalid', 'storageError', 'unknown'];
    const msgs = kinds.map((k) => signInErrorMessage(k));
    assert.equal(new Set(msgs).size, kinds.length);
    for (const m of msgs) assert.ok(m.length > 0 && m.length < 120);
    assert.equal(signInErrorMessage('rateLimited', 1), 'Too many attempts. Try again in 1 second.');
    assert.equal(signInErrorMessage('cancelled'), null, 'cancelling is not an error');
  });

  test('the sign-in screen explains why a session ended', () => {
    assert.match(signedOutNotice('expired'), /expired/);
    assert.match(signedOutNotice('revoked'), /signed out/);
    assert.equal(signedOutNotice('none'), null);
    assert.equal(signedOutNotice('signedOut'), null);
  });
});

// ==================================================================
describe('legacy identity is gone', () => {
  test('useUser never exposes a user, device id or profile creation', () => {
    const legacy = useUser();
    assert.equal(legacy.user, null);
    assert.equal(legacy.deviceId, null);
    assert.equal(legacy.createUserProfile, undefined);
  });

  test('no device id, stored profile or fake Partner creation remains in the app source', () => {
    for (const file of ['src/hooks/useUser.tsx', 'src/hooks/useAuth.tsx', 'src/navigation/AppNavigator.tsx', 'App.tsx']) {
      const src = readFileSync(resolve(ROOT, file), 'utf8');
      assert.ok(!/getAndroidId|getIosIdForVendorAsync|second_user_device|DBService\.createUser|registerForPushNotificationsAsync/.test(src), file);
    }
  });
});

// ==================================================================
// The app's import graph, followed from the entry point. Every module the app can
// load must be in it; the v1 screens and the v1 data layer must not be.
function importGraph(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    const specs = [...src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]|import\s+['"](\.[^'"]+)['"]|require\(\s*['"](\.[^'"]+)['"]\s*\)|import\(\s*['"](\.[^'"]+)['"]\s*\)/g)]
      .map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
    for (const spec of specs) {
      const base = resolve(dirname(file), spec);
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((p) => existsSync(p) && !p.endsWith('/'));
      if (target && /\.(t|j)sx?$/.test(target)) visit(target);
    }
  };
  visit(resolve(ROOT, entry));
  return [...seen].map((f) => relative(ROOT, f));
}

describe('v1 screens and data layer are unreachable', () => {
  const graph = importGraph('index.ts');
  const LEGACY = [
    'src/services/legacyDb.ts', 'src/services/legacyScreenData.ts', 'src/services/dataLayerCore.ts', 'src/services/screenCalculations.ts',
    'src/services/inboxExpense.ts', 'src/services/spaceFixtures.ts',
    'src/screens/GroupScreen.tsx',
    'src/screens/SettleScreen.tsx',
  ];

  test('the walk covers the new auth modules', () => {
    for (const f of ['App.tsx', 'src/navigation/AppNavigator.tsx', 'src/hooks/useAuth.tsx', 'src/services/auth.ts', 'src/services/googleAuth.ts', 'src/screens/auth/SignInScreen.tsx', 'src/components/GoogleSignInButton.tsx', 'src/screens/AccountScreen.tsx', 'src/theme/authTheme.ts', 'src/widgets/GroupBalanceWidget.tsx']) {
      assert.ok(graph.includes(f), `${f} reachable`);
    }
    assert.ok(graph.includes('src/screens/onboarding/OnboardingScreen.tsx'), 'signed-in onboarding gate is reachable');
    for (const f of ['spaces/SpacesApp', 'DashboardScreen', 'HistoryScreen', 'AnalyticsScreen', 'BudgetsScreen', 'SavedInsteadScreen', 'InboxScreen', 'spaces/SpaceDetailsScreen', 'members/MembersScreen']) {
      assert.ok(graph.includes(`src/screens/${f}.tsx`), `${f} reachable through the live application`);
    }
    const onboarding = readFileSync(resolve(ROOT, 'src/screens/onboarding/OnboardingScreen.tsx'), 'utf8');
    assert.match(onboarding, /case 'ready':[\s\S]*<SpacesApp accountId=\{accountId\} target=\{pushTarget\} \/>[\s\S]*case 'loading':/);
    assert.match(readFileSync(resolve(ROOT, 'src/navigation/AppNavigator.tsx'), 'utf8'), /<InviteIntentProvider enabled>/);
    assert.ok(graph.includes('src/components/invite/InvitationReview.tsx'), 'invitation review is mounted after onboarding');
    assert.ok(graph.includes('src/services/remoteMembers.ts'), 'live membership and invitation adapter');
    assert.ok(graph.includes('src/services/remoteSpaces.ts'), 'live space management adapter');
    assert.ok(!existsSync(resolve(ROOT, 'src/screens/spaces/SpacesPreview.tsx')), 'preview entry removed');
  });

  test('no v1 screen, legacy query module or fixture can be loaded', () => {
    for (const f of LEGACY) assert.ok(!graph.includes(f), `${f} must not be reachable from index.ts`);
  });

  test('the legacy files themselves are preserved for porting', () => {
    for (const f of LEGACY) assert.ok(existsSync(resolve(ROOT, f)), `${f} still exists`);
    assert.ok(!existsSync(resolve(ROOT, 'src/screens/WelcomeScreen.tsx')), 'two-person onboarding was retired');
  });
});

// ==================================================================
describe('widget neutral fallback and migration', () => {
  beforeEach(() => {
    asyncStore.clear();
    widgetUpdates.length = 0;
  });

  const isPaused = (el) => el && el.type === widget.WidgetPausedLayout;

  test('purgeWidgetCache removes every cached v1 selection and nothing else', async () => {
    asyncStore.set('widget_group_7', 'g-1');
    asyncStore.set('widget_user_7', 'legacy-user');
    asyncStore.set('widget_group_8', 'g-2');
    asyncStore.set('expense.inbox.v2.someone', '{}');
    await widget.purgeWidgetCache();
    assert.deepEqual([...asyncStore.keys()], ['expense.inbox.v2.someone']);
  });

  test('without an authorized selection the task shows the neutral tile and drops legacy widget values', async () => {
    for (const action of ['WIDGET_ADDED', 'WIDGET_UPDATE', 'WIDGET_RESIZED', 'WIDGET_CLICK']) {
      asyncStore.set('widget_group_3', 'g-1');
      asyncStore.set('widget_user_3', 'legacy-user');
      const rendered = [];
      await widget.widgetTaskHandler({ widgetInfo: { widgetId: 3 }, widgetAction: action, renderWidget: (el) => rendered.push(el) });
      assert.equal(rendered.length, 1, action);
      assert.ok(isPaused(rendered[0]), action);
      assert.equal(asyncStore.size, 0, action);
    }
  });

  test('a deleted widget renders nothing and leaves no cache', async () => {
    asyncStore.set('widget_group_4', 'g-1');
    const rendered = [];
    await widget.widgetTaskHandler({ widgetInfo: { widgetId: 4 }, widgetAction: 'WIDGET_DELETED', renderWidget: (el) => rendered.push(el) });
    assert.deepEqual(rendered, []);
    assert.equal(asyncStore.size, 0);
  });

  test('invalidating placed widgets immediately requests a neutral update', async () => {
    widget.triggerGroupBalanceWidgetUpdate('neutral');
    assert.equal(widgetUpdates.length, 1);
    assert.ok(isPaused(await widgetUpdates[0].renderWidget({ widgetId: 5 })));
  });

  test('the configuration renders only an authorized space selector and the Expo provider is enabled', () => {
    const source = readFileSync(resolve(ROOT, 'src/widgets/GroupBalanceWidget.tsx'), 'utf8');
    assert.match(source, /controller\?\.choices\(\)/);
    assert.doesNotMatch(source, /getAllUsers|selectedUser|legacyDb/);
    const { expo } = JSON.parse(readFileSync(resolve(ROOT, 'app.json'), 'utf8'));
    const plugin = expo.plugins.find((item) => Array.isArray(item) && item[0] === 'react-native-android-widget');
    assert.ok(plugin[1].widgets.some((item) => item.name === 'GroupBalanceWidget' && item.widgetFeatures === 'reconfigurable'));
  });
});

// ==================================================================
describe('Google sign-in only, temporary theme', () => {
  const read = (f) => readFileSync(resolve(ROOT, f), 'utf8');

  test('no email-code sign-in remains in the app', () => {
    for (const f of ['src/screens/auth/EmailScreen.tsx', 'src/screens/auth/CodeScreen.tsx', 'src/screens/auth/authForms.ts']) {
      assert.equal(existsSync(resolve(ROOT, f)), false, `${f} removed`);
    }
    for (const f of ['src/services/auth.ts', 'src/hooks/useAuth.tsx', 'src/screens/auth/SignInScreen.tsx']) {
      assert.ok(!/signInWithOtp|verifyOtp|sendCode|verifyCode/.test(read(f)), f);
    }
  });

  test('the Google button follows the branding guidelines; the screens use theme tokens only', () => {
    const button = read('src/components/GoogleSignInButton.tsx');
    for (const required of ["'#131314'", "'#8E918F'", "'#E3E3E3'", 'Continue with Google', '#4285F4', '#EA4335', '#FBBC05', '#34A853', 'fontSize: 14', 'height: 40']) {
      assert.ok(button.includes(required), `Google dark button spec: ${required}`);
    }
    assert.match(read('src/screens/auth/SignInScreen.tsx'), /<GoogleSignInButton/);
    for (const f of ['src/screens/auth/SignInScreen.tsx', 'src/screens/auth/AuthLayout.tsx', 'src/screens/AccountScreen.tsx']) {
      assert.ok(!/#[0-9A-Fa-f]{3,8}\b/.test(read(f)), `${f}: colours come from src/theme/authTheme.ts`);
    }
  });

  test('Credential Manager only: no legacy Google Sign-In library anywhere', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.dependencies['@react-native-google-signin/google-signin'], undefined);
    assert.equal(pkg.dependencies['google-credential'], 'file:modules/google-credential');
    assert.ok(!read('app.json').includes('google-signin'));
    for (const f of ['src/services/googleAuth.ts', 'src/services/auth.ts', 'src/screens/auth/SignInScreen.tsx']) {
      assert.ok(!read(f).includes('@react-native-google-signin'), f);
    }
    const gradle = read('modules/google-credential/android/build.gradle');
    assert.match(gradle, /androidx\.credentials:credentials:1\.6\.0"/);
    assert.match(gradle, /googleid:googleid:1\.2\.0"/);
  });

  test('temporary palette', () => {
    assert.equal(authTheme.colors.background, '#101827');
    assert.equal(authTheme.colors.surface, '#23334D');
    assert.equal(authTheme.colors.text, '#EDF1FA');
    assert.equal(authTheme.colors.accent, '#8EA8FF');
  });
});
