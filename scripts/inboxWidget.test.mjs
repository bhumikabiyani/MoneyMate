// The Expense Inbox home-screen widget: what it draws, whose payments it shows and what its taps open.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, test } from 'node:test';
import { store as asyncStore } from './test-support/stubs/asyncStorage.mjs';
import { native } from './test-support/stubs/expenseInbox.mjs';
import { widgetUpdates } from './test-support/stubs/androidWidget.mjs';
import { inboxTileHeight, inboxWidget } from '../src/widgets/inboxWidgetLayouts.tsx';
import { palettes } from '../src/theme/tokens.ts';
import { createPushIntent } from '../src/navigation/pushIntent.ts';

const widget = await import('../src/widgets/ExpenseInboxWidget.tsx');
const { InboxService, __resetInboxForTests } = await import('../src/services/inbox.ts');
const { widgetAccess } = await import('../src/services/widgetAccess.ts');

const GPAY = 'com.google.android.apps.nbu.paisa.user';
const wide = { width: 350, height: 150 };
const compact = { width: 176, height: 150 };
const items = [
  { id: 'a1', payee: 'Swiggy', source: 'GPay', amount: 349 },
  { id: 'b2', payee: 'HP Petrol Pump', source: 'HDFC Bank', amount: 2000.5 },
  { id: 'c3', payee: 'Third', source: 'GPay', amount: 5 },
];

function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  if (Array.isArray(element)) return element.flatMap(nodes);
  if (typeof element.type === 'function') return nodes(element.type(element.props));
  return [element, ...nodes(element.props.children)];
}
const texts = (drawn, scheme = 'light') => nodes(drawn[scheme]).filter((n) => n.type === 'TextWidget').map((n) => n.props.text);
const links = (drawn) => nodes(drawn.light).map((n) => n.props.clickActionData?.uri).filter(Boolean);
const tile = (props) => ({ capture: 'on', count: 0, payments: [], ...props });

describe('layout', () => {
  test('count only is one line; payments show the newest two, each with its own +', () => {
    assert.deepEqual(texts(inboxWidget(tile({ count: 3 }), wide)), ['3 payments to review']);
    assert.equal(inboxTileHeight(tile({ count: 3 }), wide), 56);
    const drawn = inboxWidget(tile({ count: 3, payments: items }), wide);
    assert.deepEqual(texts(drawn), ['3 payments to review', 'Swiggy', 'GPay', '₹349', 'HP Petrol Pump', 'HDFC Bank', '₹2,000.50']);
    assert.equal(inboxTileHeight(tile({ count: 3, payments: items }), wide), 132);
    assert.deepEqual(links(drawn), ['moneymateapp://inbox', 'moneymateapp://inbox', 'moneymateapp://inbox?item=a1',
      'moneymateapp://inbox', 'moneymateapp://inbox?item=b2']);
    const add = nodes(drawn.light).find((n) => n.props.accessibilityLabel === 'Add Swiggy, ₹349');
    assert.deepEqual([add.props.style.width, add.props.style.height], [40, 40]);
  });

  test('a small widget drops the rows that do not fit', () => {
    const payments = tile({ count: 3, payments: items });
    assert.deepEqual(texts(inboxWidget(payments, compact)), ['3 to review']);
    assert.deepEqual(texts(inboxWidget(payments, { width: 350, height: 60 })), ['3 payments to review']);
    assert.equal(inboxTileHeight(payments, { width: 350, height: 100 }), 92);
    const long = { id: 'd', payee: 'A very long shop name indeed', source: 'HDFC Bank', amount: 1234567.89 };
    assert.ok(!texts(inboxWidget(tile({ count: 1, payments: [long] }), wide)).includes('HDFC Bank'), 'the name wins over the source');
  });

  test('each state has its own words, at both widths', () => {
    const both = (props) => [wide, compact].map((size) => texts(inboxWidget(tile(props), size)));
    assert.deepEqual(both({ count: 1 }), [['1 payment to review'], ['1 to review']]);
    assert.deepEqual(both({}), [['No payments to review'], ['All done']]);
    assert.deepEqual(both({ capture: 'off' }), [['Expense Inbox is off', 'Turn on'], ['Turn on']]);
    assert.deepEqual(both({ capture: 'paused' }), [['Open MoneyMate to see your Inbox'], ['Open app']]);
    assert.deepEqual(both({ capture: 'signedOut' }), [['Open MoneyMate to see your Inbox'], ['Open app']]);
    assert.deepEqual(texts(inboxWidget(tile({ capture: 'paused' }), { width: 300, height: 60 })), ['Open MoneyMate']);
    assert.deepEqual(both({ capture: 'off', count: 2 }), [['2 payments to review'], ['2 to review']], 'found payments come first');
    assert.deepEqual(links(inboxWidget(tile({ capture: 'off' }), wide)), ['moneymateapp://inbox/capture']);
  });

  test('light and dark use their own palette', () => {
    for (const scheme of ['light', 'dark']) {
      const drawn = nodes(inboxWidget(tile({ count: 1 }), wide)[scheme]);
      assert.equal(drawn[1].props.style.backgroundColor, palettes[scheme].canvas);
    }
  });
});

describe('what a placed widget shows', () => {
  const info = { widgetName: widget.INBOX_WIDGET, widgetId: 7, ...wide };
  const pay = (shop, key = shop) => ({ key, packageName: GPAY, title: 'Payment', text: `You paid ₹349 to ${shop}`, postTime: Date.now() });
  const LEASE = 24 * 60 * 60 * 1000;
  async function draw(widgetInfo = info) {
    const drawn = [];
    await widget.inboxWidgetTaskHandler({ widgetInfo, widgetAction: 'WIDGET_UPDATE', renderWidget: (value) => drawn.push(value) });
    assert.equal(drawn.length, 1);
    return drawn[0];
  }
  /** As left natively by an earlier run of the app. */
  async function capturing(account) {
    const { setCaptureOwner, renewCaptureLease, setAccountCaptureConsent } = await import('./test-support/stubs/expenseInbox.mjs');
    await setCaptureOwner(account);
    await renewCaptureLease(account, Date.now() + LEASE);
    await setAccountCaptureConsent(account, true);
  }
  /** The app itself running, signed in to `account` (null = signed out), wired as in auth.ts. */
  async function bind(account) {
    widgetAccess.bind(account);
    await InboxService.setActiveUser(account);
  }

  beforeEach(async () => {
    await bind(null);
    __resetInboxForTests();
    native.reset();
    asyncStore.clear();
    widgetUpdates.length = 0;
  });

  test('a widget task started without the app shows a new capture and keeps it for the app', async () => {
    await capturing('alice');
    native.queue = [pay('SWIGGY')];
    // The signed-out state of a process where the app has not started is "unknown", as in a cold start.
    const cold = await InboxService.snapshot();
    assert.deepEqual([cold.accountId, cold.capture, cold.items.length], ['alice', 'on', 1]);
    assert.equal(native.pendingOf('alice'), 0, 'stored, then acknowledged');
    await bind('alice');
    assert.equal((await InboxService.getPending('alice')).length, 1);
    assert.equal((await InboxService.snapshot()).items.length, 1, 'not imported twice');
  });

  test('payments appear only if chosen, and only for the account that chose', async () => {
    await capturing('alice');
    await bind('alice');
    native.queue = [pay('SWIGGY')];
    assert.deepEqual(texts(await draw()), ['1 payment to review'], 'count only until chosen');
    assert.deepEqual(await widget.loadInboxChoice(7), { accountId: 'alice', payments: null });
    assert.ok(texts(await widget.chooseInboxWidget(info, { accountId: 'alice', payments: true })).includes('₹349'));
    assert.deepEqual(await widget.loadInboxChoice(7), { accountId: 'alice', payments: true });

    await bind('blair');
    await capturing('blair');
    native.queue = [pay('CHEMIST')];
    assert.deepEqual(texts(await draw()), ['1 payment to review']);
    assert.deepEqual(await widget.loadInboxChoice(7), { accountId: 'blair', payments: null });
  });

  test('signed out shows nothing of the Inbox; consent off and an expired lease say so', async () => {
    await capturing('alice');
    await bind('alice');
    native.queue = [pay('SWIGGY')];
    await InboxService.syncNow('alice');
    await bind(null);
    assert.deepEqual(texts(await draw()), ['Open MoneyMate to see your Inbox']);
    await bind('blair');
    assert.deepEqual(texts(await draw()), ['Expense Inbox is off', 'Turn on']);
    await capturing('blair');
    native.leaseUntil = 0;
    assert.deepEqual(texts(await draw()), ['Open MoneyMate to see your Inbox']);
  });

  test('an account switch while the widget is being drawn never leaves the old payments', async () => {
    await capturing('alice');
    await bind('alice');
    await widget.chooseInboxWidget(info, { accountId: 'alice', payments: true });
    native.queue = [pay('SWIGGY')];
    native.beginDelayMs = 20;
    const drawing = draw();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await bind(null);
    assert.deepEqual(texts(await drawing), ['Open MoneyMate to see your Inbox']);
  });

  test('adding, ignoring and changing consent redraw the widget', async () => {
    await capturing('alice');
    await bind('alice');
    native.queue = [pay('SWIGGY')];
    await InboxService.syncNow('alice');
    const [item] = await InboxService.getPending('alice');
    widgetUpdates.length = 0;
    await InboxService.markIgnored(item.id, 'alice');
    assert.deepEqual(widgetUpdates.map((u) => u.widgetName), [widget.INBOX_WIDGET]);
    assert.deepEqual(texts(await widgetUpdates[0].renderWidget(info)), ['No payments to review']);
    await InboxService.setAccountConsent('alice', false);
    assert.equal(widgetUpdates.length, 2);
  });

  test('signing in and renewing capture are seen by the widget, however slowly Android applies them', async () => {
    await capturing('alice');
    await InboxService.setActiveUser(null);
    widgetAccess.bind('alice');
    void InboxService.setActiveUser('alice'); // not awaited: the redraw starts while it is applied
    assert.deepEqual(texts(await draw()), ['Open MoneyMate to see your Inbox'], 'a new binding has no lease yet');
    widgetUpdates.length = 0;
    await InboxService.renewCaptureLease('alice');
    assert.equal(widgetUpdates.length, 1);
    assert.deepEqual(texts(await widgetUpdates[0].renderWidget(info)), ['No payments to review']);
  });

  test('a first sign-in waits for the account to be bound natively', async () => {
    widgetAccess.bind('alice');
    void InboxService.setActiveUser('alice');
    assert.equal((await InboxService.snapshot())?.accountId, 'alice');
  });

  test('removing the widget or deleting the account forgets the choice', async () => {
    await capturing('alice');
    await bind('alice');
    for (const id of [7, 8]) await widget.chooseInboxWidget({ ...info, widgetId: id }, { accountId: 'alice', payments: true });
    await widget.chooseInboxWidget({ ...info, widgetId: 9 }, { accountId: 'blair', payments: true });
    await widget.inboxWidgetTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_DELETED', renderWidget: assert.fail });
    const left = () => [...asyncStore.keys()].filter((key) => key.startsWith('widget.inbox'));
    assert.deepEqual(left(), ['widget.inbox.v1.8', 'widget.inbox.v1.9']);
    await widget.forgetInboxWidgets('alice');
    assert.deepEqual(left(), ['widget.inbox.v1.9']);
  });
});

test('widget links open the Inbox, one payment or the capture settings, after sign-in', () => {
  let auth = { status: 'loading' };
  const intent = createPushIntent(() => auth);
  intent.receiveShortcut('moneymateapp://inbox?item=a1b2c3');
  auth = { status: 'signedIn', accountId: 'alice', epoch: 1 };
  intent.syncAuth();
  assert.deepEqual([intent.snapshot().shortcut, intent.snapshot().inbox, intent.snapshot().spaceId], ['inbox', { item: 'a1b2c3' }, null]);
  intent.receiveShortcut('moneymateapp://inbox/capture');
  assert.deepEqual(intent.snapshot().inbox, { capture: true });
  intent.receiveShortcut('moneymateapp://inbox');
  assert.deepEqual(intent.snapshot().inbox, {});
  const before = intent.snapshot();
  for (const bad of ['moneymateapp://inbox?item=', 'moneymateapp://inbox?item=a/b', 'moneymateapp://inboxes', 'https://inbox']) intent.receiveShortcut(bad);
  assert.equal(intent.snapshot(), before);
});

test('app.json, the app and the native capture code agree on the widget name', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const { widgets } = JSON.parse(read('app.json')).expo.plugins.find((p) => p[0] === 'react-native-android-widget')[1];
  assert.ok(widgets.some((w) => w.name === widget.INBOX_WIDGET));
  assert.ok(read('modules/expense-inbox/android/src/main/java/expo/modules/expenseinbox/InboxWidget.kt').includes(`"widget.${widget.INBOX_WIDGET}"`));
});

describe('sheets after widget setup', () => {
  test('a sheet the setup screen took down is drawn again once the app is in front', async () => {
    const { AppState } = await import('./test-support/stubs/reactNative.mjs');
    const { modalHost } = await import('../src/components/modalHost.ts');
    let redraws = 0;
    const stop = modalHost.subscribe(() => { redraws++; });
    const first = modalHost.snapshot();

    // Leaving and reopening the app keeps its sheets, so nothing is redrawn.
    AppState.to('background');
    AppState.to('active');
    assert.equal(modalHost.snapshot(), first);

    // Setup closes to the launcher: wait for the app, then redraw once.
    AppState.to('background');
    modalHost.setupClosed();
    assert.equal(modalHost.snapshot(), first);
    AppState.to('active');
    assert.notEqual(modalHost.snapshot(), first);
    AppState.to('background');
    AppState.to('active');
    assert.equal(redraws, 1);

    // The app was already back in front when setup finished closing.
    modalHost.setupClosed();
    assert.equal(redraws, 2);
    stop();
  });

  test('both setup screens report closing, and every sheet is keyed by it', () => {
    const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.match(read('widgets/WidgetSetup.tsx'), /useEffect\(\(\) => modalHost\.setupClosed, \[\]\)/);
    for (const screen of ['GroupWidgetConfigScreen', 'InboxWidgetConfigScreen']) assert.match(read(`widgets/${screen}.tsx`), /<WidgetSetup>/);
    assert.match(read('components/Modal.tsx'), /<RNModal key=\{host\}/);
  });
});
