// Ting watcher: reads new messages in your own Telegram chat with @tiiding_bot ("Ting") and in the
// Smart LP topic of the Ting Alpha group, and saves each alert, with the Solana addresses found in
// it, to data/ting-alerts.jsonl and data/smartlp-alerts.jsonl for the app to pick up. Read-only by
// design: it never sends, reacts, joins or marks anything read, and reads no other chat.
//
// Off until switched on in the app (data/ting-config.json) and signed in once with
// `npm run ting-login` (data/ting.session). Uses Telegram's official user API through GramJS, with
// your own api_id / api_hash from my.telegram.org in .env.local. Started by `npm start`.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAlert, urlsOf } from './ting-parse.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BOT = 'tiiding_bot';
/** The Smart LP topic: t.me/ting_alpha/48 (the group's username and the topic's id). */
export const SMART_LP = { chat: 'ting_alpha', topic: 48 };

export function paths(dataDir = process.env.JOURNAL_DATA ?? join(ROOT, 'data')) {
  return {
    dir: dataDir,
    session: join(dataDir, 'ting.session'),
    config: join(dataDir, 'ting-config.json'),
    status: join(dataDir, 'ting-status.json'),
    alerts: join(dataDir, 'ting-alerts.jsonl'),
    smartAlerts: join(dataDir, 'smartlp-alerts.jsonl'),
  };
}

/** api_id / api_hash from .env.local (TG_API_ID=..., TG_API_HASH=...). */
export async function readKeys(file = join(ROOT, '.env.local')) {
  try {
    const env = Object.fromEntries(
      (await readFile(file, 'utf8'))
        .split(/\r?\n/)
        .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
    );
    const apiId = Number(env.TG_API_ID);
    return apiId && env.TG_API_HASH ? { apiId, apiHash: env.TG_API_HASH } : undefined;
  } catch {
    return undefined;
  }
}

/** Temporary Telegram errors worth retrying: -500 "No workers running", timeouts, dropped connections. */
export function isTransient(e) {
  const text = `${e?.errorMessage ?? ''} ${e?.message ?? ''} ${e?.code ?? ''}`;
  return e?.code === -500 || /No workers running|TIMEOUT|timed? ?out|ECONNRESET|connection closed|Not connected/i.test(text);
}

const readJson = async (file, fallback) => {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
};

/** Turns one Telegram message into a saved alert row. */
export function alertRow(message, maxText = 2000) {
  const text = String(message?.message ?? '');
  const urls = urlsOf(message);
  return {
    id: Number(message.id),
    t: Number(message.date) * 1000,
    text: text.slice(0, maxText),
    urls: urls.slice(0, 20),
    addresses: parseAlert({ text, urls }),
  };
}

/** Whether a message was posted in a forum topic (its first message, or a message under it). */
export function inTopic(m, topic) {
  if (Number(m?.id) === topic) return true;
  const r = m?.replyTo;
  if (!r) return false;
  return Number(r.replyToTopId) === topic || (!!r.forumTopic && Number(r.replyToMsgId) === topic);
}

/**
 * The watcher, with the Telegram client injected so it can be tested with a fake one.
 * `makeClient(session, keys)` returns an object with connect(), checkAuthorization(),
 * getEntity(username), getMessages(entity, { limit, replyTo? }), onNewMessage(chat, handler), disconnect().
 */
export function createWatcher({ makeClient, files = paths(), keysFile, log = console.log, pollMs = 5000 }) {
  let client;
  let running = false;
  let lastId = 0;
  let lastAlertAt;
  let timer;
  /** The Smart LP topic: its state, and the newest message id saved. */
  let smart = { state: 'stopped' };
  let lastSmartId = 0;

  const status = (state, message = '') =>
    writeFile(files.status, JSON.stringify({ state, message, at: Date.now(), lastAlertAt, smartLp: smart }, null, 2)).catch(() => undefined);

  /** A Smart LP post: kept only when it's an alert (the topic also has chat), with its full text. */
  async function saveSmart(message) {
    const row = alertRow(message, 4096);
    if (!row.id || row.id <= lastSmartId) return;
    lastSmartId = row.id;
    if (!/Smart LP alert/i.test(row.text)) return;
    await appendFile(files.smartAlerts, JSON.stringify(row) + '\n');
    smart = { ...smart, state: 'connected', lastAlertAt: row.t };
    log(`Smart LP alert: ${row.text.split('\n')[0].slice(0, 80)}`);
    await status('connected');
  }

  /** Reads the Smart LP topic: the last 30 posts it missed, then new ones. A failure here leaves Ting running. */
  async function startSmart() {
    const { smartLp = true } = await readJson(files.config, {});
    if (!smartLp) {
      smart = { state: 'off' };
      return;
    }
    try {
      const group = await client.getEntity(SMART_LP.chat);
      const saved = (await readFile(files.smartAlerts, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
      lastSmartId = saved.length ? Number(JSON.parse(saved.at(-1)).id) || 0 : 0;
      const recent = await client.getMessages(group, { replyTo: SMART_LP.topic, limit: 30 });
      for (const m of [...recent].reverse()) await saveSmart(m);
      // By id, like the bot: GramJS turns each chat filter into a string, so an entity object became
      // "[object Object]" and new topic posts were never matched (only the catch-up on start saw them).
      client.onNewMessage(group.id, (m) => (inTopic(m, SMART_LP.topic) ? saveSmart(m) : undefined));
      smart = { ...smart, state: 'connected' };
      log(`Ting reader: watching the Smart LP topic of ${SMART_LP.chat} (read-only)`);
    } catch (e) {
      smart = { state: 'error', message: `Smart LP: ${String(e?.errorMessage ?? e?.message ?? e).slice(0, 160)}` };
    }
  }

  async function save(message) {
    const row = alertRow(message);
    if (!row.id || row.id <= lastId) return;
    lastId = row.id;
    lastAlertAt = row.t;
    await appendFile(files.alerts, JSON.stringify(row) + '\n');
    const found = row.addresses.map((a) => `${a.kind} ${a.address.slice(0, 4)}…${a.address.slice(-4)}`).join(', ') || 'no address found';
    log(`Ting alert: ${row.text.split('\n')[0].slice(0, 80)} (${found})`);
    await status('connected');
  }

  async function start() {
    const keys = await readKeys(keysFile);
    const session = (await readFile(files.session, 'utf8').catch(() => '')).trim();
    if (!keys || !session) return status('not-signed-in', 'Run `npm run ting-login` once to sign in.');
    client = await makeClient(session, keys);
    await client.connect();
    if (!(await client.checkAuthorization())) {
      await client.disconnect().catch(() => undefined);
      client = undefined;
      return status('not-signed-in', 'The saved Telegram session was signed out. Run `npm run ting-login` again.');
    }
    const bot = await client.getEntity(BOT);
    const saved = (await readFile(files.alerts, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
    lastId = saved.length ? Number(JSON.parse(saved.at(-1)).id) || 0 : 0;
    // Catch up on alerts that arrived while it was off (oldest first).
    const recent = await client.getMessages(bot, { limit: 20 });
    for (const m of [...recent].reverse()) if (!m.out) await save(m);
    client.onNewMessage(bot.id, (m) => (m.out ? undefined : save(m)));
    running = true;
    log('Ting reader: watching your chat with @' + BOT + ' (read-only)');
    await startSmart();
    await status('connected');
  }

  async function stop(state = 'stopped', message = '') {
    running = false;
    smart = { state: 'stopped' };
    if (client) await client.disconnect().catch(() => undefined);
    client = undefined;
    await status(state, message);
  }

  /** Checks the on/off switch and (re)connects or stops to match it. */
  async function tick() {
    const { enabled, smartLp = true } = await readJson(files.config, { enabled: false });
    try {
      // The Smart LP switch changed while connected: reconnect so it's read (or not) from now on.
      if (enabled && running && smartLp !== (smart.state !== 'off')) await stop();
      if (enabled && !running) await start();
      else if (!enabled && running) await stop();
      else if (!enabled) await status('stopped');
    } catch (e) {
      // Temporary Telegram errors: report and try again on the next tick (every few seconds).
      await stop(isTransient(e) ? 'stopped' : 'error', isTransient(e) ? 'Telegram busy, retrying…' : String(e?.message ?? e));
    }
  }

  return {
    async run() {
      await mkdir(files.dir, { recursive: true });
      await tick();
      timer = setInterval(tick, pollMs);
    },
    tick,
    stop: async () => {
      clearInterval(timer);
      await stop();
    },
  };
}

/** The real client: GramJS, signed in with the saved session string. */
export async function gramClient(session, { apiId, apiHash }) {
  const { TelegramClient } = await import('telegram');
  const { StringSession } = await import('telegram/sessions/index.js');
  const { NewMessage } = await import('telegram/events/index.js');
  const { Logger } = await import('telegram/extensions/index.js');
  const c = new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 5,
    deviceModel: 'LP Close Advisor reader',
    appVersion: '1.0',
    baseLogger: new Logger('error'),
  });
  return {
    connect: () => c.connect(),
    checkAuthorization: () => c.checkAuthorization(),
    getEntity: (u) => c.getEntity(u),
    getMessages: (e, o) => c.getMessages(e, o),
    onNewMessage: (chat, handler) => c.addEventHandler((ev) => handler(ev.message), new NewMessage({ chats: [chat], incoming: true })),
    disconnect: () => c.disconnect(),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // GramJS can reject from its receive loop (e.g. "-500 No workers running"); log it and keep
  // running, the next tick reconnects.
  process.on('unhandledRejection', (e) => console.error('Ting reader:', e?.errorMessage ?? e?.message ?? e));
  const w = createWatcher({ makeClient: gramClient });
  w.run().catch((e) => console.error('Ting reader failed:', e?.message ?? e));
  const quit = () => w.stop().finally(() => process.exit(0));
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
}
