// Tests for the Ting reader with a fake Telegram client: `node --test server/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { feeTags, parseAlert, parseFields, urlsOf } from './ting-parse.mjs';
import { createWatcher, paths } from './ting.mjs';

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

/** A fake Telegram client: two old messages in the chat, and a way to push a new one. */
function fakeClient(state) {
  let handler;
  return async () => ({
    connect: async () => (state.connected = true),
    checkAuthorization: async () => state.authorized,
    getEntity: async (u) => ({ id: 42, username: u }),
    getMessages: async () => [
      { id: 2, date: 1_800_000_100, message: `New pool https://app.meteora.ag/dlmm/${POOL}` },
      { id: 1, date: 1_800_000_000, message: 'older', out: false },
    ],
    onNewMessage: (chatId, h) => {
      state.chatId = chatId;
      handler = h;
      state.push = (m) => handler(m);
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
