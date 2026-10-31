// Tests for the Ting reader with a fake Telegram client: `node --test server/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { feeTags, parseAlert, parseFields, urlsOf } from './ting-parse.mjs';
import { SMART_LP, createWatcher, inTopic, paths } from './ting.mjs';
import { minutes, parseSmartLp, usd } from './smartlp-parse.mjs';

const POOL = '6o59SycG85bY81wEd8Tf2S8ETj2N6CcHU1XXyPLo59eZ';
const MINT = 'GWe3TNg1UPxeaSazxK8U49PDAqXCaX9Jc8zbttFLpump';
const OTHER = 'So11111111111111111111111111111111111111112';

test('finds pools and tokens from links, then bare addresses', () => {
  const found = parseAlert({
    text: `🔥 COMPUTE volume x5\nCA: ${MINT}\nalso ${OTHER}`,
    urls: [`https://app.meteora.ag/dlmm/${POOL}`, `https://gmgn.ai/sol/token/${MINT}`],
  });
  assert.deepEqual(
    found.map((f) => [f.kind, f.address]),
    [['pool', POOL], ['token', MINT], ['unknown', OTHER]],
  );
});

test('upgrades an unknown text address when a link says what it is', () => {
  const found = parseAlert({ text: `CA ${MINT}`, urls: [`https://jup.ag/swap/SOL-${MINT}`] });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'token');
});

test('reads URLs from link entities and inline buttons', () => {
  const urls = urlsOf({ entities: [{ url: 'https://a' }, {}], replyMarkup: { rows: [{ buttons: [{ url: 'https://b' }, { text: 'x' }] }] } });
  assert.deepEqual(urls, ['https://a', 'https://b']);
});

test('ignores messages with no addresses but keeps them', () => {
  assert.deepEqual(parseAlert({ text: 'Good morning! No alerts.' }), []);
});

/** A Smart LP alert (made up, same layout as the real ones). */
const SMART_TEXT = `🧠 Smart LP alert · Test - Wrapped SOL
📍 ${MINT}
📐 bin step 200 · fee 2% · Quote-only
🔗 Meteora · GMGN chart
✅ 2 proven wallets (strong lifetime PnL, win rate and recent form) are LPing here:

━━━━━━━━━━━━━━

👛 Smart wallet 1
🏅 75% win rate
🗓 30D +$1,275 · 7D -$2,264 · holds ~2.2h
📦 In this pool now: 2 positions · $703 deployed · +$6.59 (+0.9%)

1️⃣ Spot · Imbalanced · 🔴 Out of range ↑ (price is above)
├ 💵 Put in $503 → worth $502 now
├ 💸 Fees $13.84 ($0.00 claimed + $13.84 unclaimed)
├ 📈 PnL +$12.80 (+2.5%) · open 1m
├ 🎯 Range 0.0₄317 → 0.0₃124 (292% wide, 70 bins)
└ 🧮 Holding 0% Test / 100% SOL

2️⃣ LP position · 🟢 In range
├ 💵 Put in $200 → worth $192 now
├ 📉 PnL -$6.20 (-3.1%) · open 1h 5m
├ 🎯 Range 0.0₃14 → 0.0₃549 (97% wide, 40 bins)
└ 🧮 Holding 8% Test / 92% SOL

━━━━━━━━━━━━━━

👛 Smart wallet 2
🏅 65% win rate
🗓 30D +$28.8K · 7D +$568 · holds ~22m
📦 No open position in this pool right now (it was only seen closing positions).`;

/** A fake Telegram client: two old messages in the chat, two posts in the Smart LP topic, and a way to push new ones. */
function fakeClient(state) {
  const handlers = new Map();
  return async () => ({
    connect: async () => (state.connected = true),
    checkAuthorization: async () => state.authorized,
    getEntity: async (u) => (u === SMART_LP.chat ? { id: 77, username: u } : { id: 42, username: u }),
    getMessages: async (e, o) =>
      e.id === 77
        ? (state.topicAsked = o.replyTo, [
            { id: 11, date: 1_800_000_150, message: 'chat in the topic', replyTo: { forumTopic: true, replyToMsgId: SMART_LP.topic } },
            { id: 10, date: 1_800_000_100, message: SMART_TEXT, replyTo: { forumTopic: true, replyToMsgId: SMART_LP.topic }, entities: [{ url: `https://app.meteora.ag/dlmm/${POOL}` }] },
          ])
        : [
            { id: 2, date: 1_800_000_100, message: `New pool https://app.meteora.ag/dlmm/${POOL}` },
            { id: 1, date: 1_800_000_000, message: 'older', out: false },
          ],
    onNewMessage: (chat, h) => {
      // GramJS stringifies chat filters, so an entity object can never match: only ids are accepted.
      if (typeof chat === 'object') throw new Error('Cannot find any entity corresponding to "[object Object]"');
      const id = chat;
      if (state.chatId === undefined) state.chatId = id;
      handlers.set(id, h);
      state.push = (m) => handlers.get(42)(m);
      state.pushGroup = (m) => handlers.get(77)?.(m);
    },
    disconnect: async () => (state.connected = false),
    send: () => {
      throw new Error('must never send');
    },
  });
}

async function setup(authorized = true) {
  const dir = await mkdtemp(join(tmpdir(), 'ting-'));
  const files = paths(dir);
  const keysFile = join(dir, '.env.local');
  await writeFile(keysFile, 'TG_API_ID=123\nTG_API_HASH=abc\n');
  await writeFile(files.session, 'session-string');
  const state = { authorized };
  const logs = [];
  const w = createWatcher({ makeClient: fakeClient(state), files, keysFile, log: (l) => logs.push(l), pollMs: 1e9 });
  return { files, state, logs, w };
}

const rows = async (file) => (await readFile(file, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const statusOf = async (files) => JSON.parse(await readFile(files.status, 'utf8')).state;

test('stays off until switched on', async () => {
  const { files, state, w } = await setup();
  await w.tick();
  assert.equal(state.connected, undefined);
  assert.equal(await statusOf(files), 'stopped');
});

test('catches up, then saves new alerts from the Ting chat only, read-only', async () => {
  const { files, state, logs, w } = await setup();
  await writeFile(files.config, JSON.stringify({ enabled: true }));
  await w.tick();
  assert.equal(state.chatId, 42);
  assert.equal(await statusOf(files), 'connected');
  let saved = await rows(files.alerts);
  assert.deepEqual(saved.map((r) => r.id), [1, 2]);
  assert.equal(saved[1].addresses[0].kind, 'pool');
  await state.push({ id: 3, date: 1_800_000_200, message: `CA ${MINT}`, replyMarkup: { rows: [{ buttons: [{ url: `https://gmgn.ai/sol/token/${MINT}` }] }] } });
  await state.push({ id: 3, date: 1_800_000_200, message: 'duplicate delivery' });
  await state.push({ id: 4, date: 1_800_000_300, message: 'my own message', out: true });
  saved = await rows(files.alerts);
  assert.deepEqual(saved.map((r) => r.id), [1, 2, 3]);
  assert.equal(saved[2].addresses[0].kind, 'token');
  assert.ok(logs.some((l) => l.startsWith('Ting alert:')));
  // Switching off disconnects.
  await writeFile(files.config, JSON.stringify({ enabled: false }));
  await w.tick();
  assert.equal(state.connected, false);
  assert.equal(await statusOf(files), 'stopped');
});

test('reports not signed in when the session was revoked', async () => {
  const { files, w } = await setup(false);
  await writeFile(files.config, JSON.stringify({ enabled: true }));
  await w.tick();
  assert.equal(await statusOf(files), 'not-signed-in');
});

test('treats -500 and timeouts as temporary', async () => {
  const { isTransient } = await import('./ting.mjs');
  assert.equal(isTransient({ code: -500, errorMessage: 'No workers running' }), true);
  assert.equal(isTransient(new Error('TIMEOUT')), true);
  assert.equal(isTransient({ code: 401, errorMessage: 'AUTH_KEY_UNREGISTERED' }), false);
});

test('a temporary error at startup retries instead of failing', async () => {
  const { files, state, w } = await setup();
  let calls = 0;
  const flaky = createWatcher({
    makeClient: async (...a) => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('No workers running'), { code: -500 });
      return (await fakeClient(state))(...a);
    },
    files,
    keysFile: join(files.dir, '.env.local'),
    log: () => undefined,
    pollMs: 1e9,
  });
  await writeFile(files.config, JSON.stringify({ enabled: true }));
  await flaky.tick();
  assert.equal(await statusOf(files), 'stopped');
  await flaky.tick();
  assert.equal(await statusOf(files), 'connected');
  await w.stop();
});

test('parses the stats line of an alert', () => {
  const text = `🔥 Some Token (SOME)\n\n💰 MCap $183.61K · ⚡ 5m Vol $102.04K · 💸 Fees 96.4 SOL · 💧 Liq $30.08K\n\n${MINT}\n\nlaunchpad pump.fun · age 55m · holders 1.71K\n\n🛡 top 13.22% · bots 60.531% · 👑 1/349`;
  assert.deepEqual(parseFields(text), {
    mcapUsd: 183610,
    vol5mUsd: 102040,
    feesSol: 96.4,
    liqUsd: 30080,
    launchpad: 'pump.fun',
    ageMin: 55,
    holders: 1710,
    botsPct: 60.531,
    topPct: 13.22,
    crown: '1/349',
  });
});

test('leaves out stats an alert does not have', () => {
  const f = parseFields('💰 MCap $96.68K · 💸 Fees 13.03 SOL\n🛡 bots 43.625% · 👑 41/2.10K');
  assert.deepEqual(Object.keys(f).sort(), ['botsPct', 'crown', 'feesSol', 'mcapUsd']);
  assert.equal(f.topPct, undefined);
});

test('tags fees for age within an age bucket, and not with too few alerts', () => {
  const young = Array.from({ length: 8 }, (_, i) => ({ id: i, fields: { feesSol: (i + 1) * 10, ageMin: 30 } }));
  const old = [{ id: 100, fields: { feesSol: 1, ageMin: 600 } }];
  const tags = feeTags([...young, ...old]);
  assert.equal(tags.get(0).tag, 'low');
  assert.equal(tags.get(7).tag, 'high');
  assert.equal(tags.get(4).tag, undefined);
  assert.equal(tags.get(0).bucket, 'under 1h');
  assert.equal(tags.get(0).bucketN, 8);
  // Fees per hour: 10 SOL over 30 minutes.
  assert.equal(tags.get(0).feesPerHour, 20);
  // Alone in its bucket: no tag.
  assert.equal(tags.get(100).tag, undefined);
  assert.equal(tags.get(100).bucketN, 1);
});

test('reads the Smart LP topic too: alerts only, from that topic only, read-only', async () => {
  const { files, state, logs, w } = await setup();
  await writeFile(files.config, JSON.stringify({ enabled: true }));
  await w.tick();
  assert.equal(state.topicAsked, SMART_LP.topic);
  let saved = await rows(files.smartAlerts);
  // The chat message in the topic isn't kept.
  assert.deepEqual(saved.map((r) => r.id), [10]);
  assert.equal(saved[0].addresses[0].kind, 'pool');
  // Full text kept (longer than the Ting limit would allow for big alerts).
  assert.equal(saved[0].text, SMART_TEXT);
  // A new alert in the topic is saved; one in another topic of the group, or the General topic, isn't.
  await state.pushGroup({ id: 12, date: 1_800_000_200, message: SMART_TEXT, replyTo: { forumTopic: true, replyToMsgId: SMART_LP.topic } });
  await state.pushGroup({ id: 13, date: 1_800_000_210, message: SMART_TEXT, replyTo: { forumTopic: true, replyToMsgId: 5 } });
  await state.pushGroup({ id: 14, date: 1_800_000_220, message: SMART_TEXT });
  saved = await rows(files.smartAlerts);
  assert.deepEqual(saved.map((r) => r.id), [10, 12]);
  assert.ok(logs.some((l) => l.startsWith('Smart LP alert:')));
  const st = JSON.parse(await readFile(files.status, 'utf8'));
  assert.equal(st.smartLp.state, 'connected');
  // Ting alerts still go to their own file.
  assert.deepEqual((await rows(files.alerts)).map((r) => r.id), [1, 2]);
  await w.stop();
});

test('Smart LP can be switched off on its own', async () => {
  const { files, state, w } = await setup();
  await writeFile(files.config, JSON.stringify({ enabled: true, smartLp: false }));
  await w.tick();
  assert.equal(state.topicAsked, undefined);
  assert.equal(JSON.parse(await readFile(files.status, 'utf8')).smartLp.state, 'off');
  await w.stop();
});

test('knows which messages belong to a forum topic', () => {
  assert.equal(inTopic({ id: 48 }, 48), true);
  assert.equal(inTopic({ id: 50, replyTo: { forumTopic: true, replyToMsgId: 48 } }, 48), true);
  assert.equal(inTopic({ id: 51, replyTo: { forumTopic: true, replyToMsgId: 50, replyToTopId: 48 } }, 48), true);
  assert.equal(inTopic({ id: 52, replyTo: { forumTopic: true, replyToMsgId: 9 } }, 48), false);
  assert.equal(inTopic({ id: 53 }, 48), false);
});

test('parses a Smart LP alert: pool setup, wallets, their record and positions', () => {
  const f = parseSmartLp(SMART_TEXT);
  assert.equal(f.name, 'Test - Wrapped SOL');
  assert.deepEqual([f.binStep, f.feePct, f.side, f.walletCount, f.wallets.length], [200, 2, 'Quote-only', 2, 2]);
  const [a, b] = f.wallets;
  assert.deepEqual([a.n, a.winRatePct, a.pnl30dUsd, a.pnl7dUsd, a.holdMin, a.positionsNow, a.deployedUsd, a.pnlUsd, a.pnlPct], [1, 75, 1275, -2264, 132, 2, 703, 6.59, 0.9]);
  assert.equal(a.positions.length, 2);
  assert.deepEqual(
    [a.positions[0].shape, a.positions[0].inRange, a.positions[0].side, a.positions[0].putInUsd, a.positions[0].feesUsd, a.positions[0].pnlPct, a.positions[0].openMin, a.positions[0].widthPct, a.positions[0].bins, a.positions[0].tokenPct],
    ['Spot', false, 'above', 503, 13.84, 2.5, 1, 292, 70, 0],
  );
  assert.deepEqual([a.positions[1].inRange, a.positions[1].pnlUsd, a.positions[1].openMin, a.positions[1].bins], [true, -6.2, 65, 40]);
  assert.deepEqual([b.pnl30dUsd, b.holdMin, b.positionsNow, b.closingOnly], [28800, 22, 0, true]);
  assert.equal(parseSmartLp('damn this tracker is getting better'), undefined);
  assert.deepEqual([usd('-$1.2M'), usd('$0.00'), minutes('2d 3h')], [-1.2e6, 0, 3060]);
});
