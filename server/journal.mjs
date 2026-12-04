// Prediction journal for LP Close Advisor. A tiny local HTTP server (no dependencies) that keeps
// recovery-outlook predictions, their scored outcomes and the learned model in ./data, so they
// survive browser changes and can be analysed. Listens on 127.0.0.1 only; the Angular dev server
// proxies /api/journal to it (proxy.conf.mjs).
//
//   GET  /api/journal/predictions        all predictions (JSON array)
//   POST /api/journal/predictions        append one or more predictions
//   GET  /api/journal/outcomes           all outcomes
//   POST /api/journal/outcomes           append one or more outcomes
//   GET  /api/journal/model              learned model state ({} if none)
//   PUT  /api/journal/model              replace learned model state
//   GET  /api/journal/gt/<path>?<query>  GeckoTerminal, shared by every tab (gt-proxy.mjs)
import { createServer } from 'node:http';
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { feeTags, parseFields } from './ting-parse.mjs';
import { parseSmartLp } from './smartlp-parse.mjs';
import { GtProxy, allowedPath } from './gt-proxy.mjs';
import { backupData, backupDir } from './backup.mjs';
import { createLpFlow, POLL_MS } from './lp-flow.mjs';
import { diffOf, discardChange, fromApp, listChanges, mergeChange, shotOf } from './changes.mjs';
import { buildActivity } from './activity.mjs';
import { dailyRate } from './daily-rate.mjs';
import { historyRows, queryHistory } from './history.mjs';

const PORT = Number(process.env.JOURNAL_PORT ?? 4310);
const DATA = process.env.JOURNAL_DATA ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
// The app's own folder (git repo), for Changes waiting (changes.mjs).
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  predictions: join(DATA, 'predictions.jsonl'),
  outcomes: join(DATA, 'outcomes.jsonl'),
  // Re-range or wait suggestions and their scores (append-only, like the journal).
  rerange: join(DATA, 'rerange.jsonl'),
  'rerange-outcomes': join(DATA, 'rerange-outcomes.jsonl'),
  // Live volume calls, both ways (fixed ratios and the sliding horizon), each time either changes.
  'live-alerts': join(DATA, 'live-alerts.jsonl'),
  // Held positions' peaks (fees in) and give-back alarms, to tune the give-back levels later.
  peaks: join(DATA, 'peaks.jsonl'),
  // Held positions each refresh (PnL after fee, verdict, live call, TP, low/peak) and every alert fired:
  // so closed positions can show what you'd have made at each signal.
  'position-log': join(DATA, 'position-log.jsonl'),
  'alerts-log': join(DATA, 'alerts-log.jsonl'),
  // Outside API calls per source and purpose, every 10 minutes (counts only), to measure call savings.
  'api-usage': join(DATA, 'api-usage.jsonl'),
  // Other LPs in each checked pool (counts only: owners, known winners, bots), to test whether they predict outcomes.
  'lp-presence': join(DATA, 'lp-presence.jsonl'),
  // LP flow for held pools, each minute (counts and SOL only), to test whether LP exits lead dumps.
  'lp-flow': join(DATA, 'lp-flow.jsonl'),
  // Freeze recorder (src/app/perf.ts): long tasks, slow clicks and slow steps (milliseconds), and a memory row a minute (heap MB, store row counts).
  perf: join(DATA, 'perf.jsonl'),
};
const MODEL = join(DATA, 'model.json');
// Solana Tracker credits used this billing period (no key, just counts).
const ST_USAGE = join(DATA, 'st-usage.json');
// Backup RPC (e.g. Helius) credits used this billing period (counts only, never the URL or key).
const USAGE_FILES = { 'st-usage': ST_USAGE, 'rpc-usage': join(DATA, 'rpc-usage.json') };
const MAX_BODY = 5 * 1024 * 1024;

async function readJsonl(file) {
  try {
    const text = await readFile(file, 'utf8');
    return text
      .split('\n')
      .filter((l) => l.trim())
      .flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return []; // A torn last line from a crash: skip it.
        }
      });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

/** History rows, rebuilt only when one of its logs changed (reading them all takes about half a second). */
const HISTORY_FILES = { ting: 'ting-alerts.jsonl', smartlp: 'smartlp-alerts.jsonl', predictions: 'predictions.jsonl', outcomes: 'outcomes.jsonl', alertsLog: 'alerts-log.jsonl' };
let historyCache = { key: '', rows: [] };
async function historyAll() {
  const stamp = async (f) => {
    try {
      const s = await stat(join(DATA, f));
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return '-';
    }
  };
  const key = (await Promise.all(Object.values(HISTORY_FILES).map(stamp))).join('|');
  if (key !== historyCache.key) {
    const entries = await Promise.all(Object.entries(HISTORY_FILES).map(async ([k, f]) => [k, await readJsonl(join(DATA, f))]));
    historyCache = { key, rows: historyRows(Object.fromEntries(entries)) };
  }
  return historyCache.rows;
}

/** A wallet's history can run to thousands of positions. */
const PERSONAL_MAX = 20 * 1024 * 1024;

function body(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

await mkdir(DATA, { recursive: true });
const gt = new GtProxy();
// LP flow for the pools you hold, polled here every minute (a background tab can't keep time).
const lpFlow = createLpFlow();
setInterval(() => void lpFlow.poll(), POLL_MS);

createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const path = u.pathname.replace(/^\/api\/journal/, '');
    const kind = path.slice(1);
    // Your own trading history per wallet (personal.service.ts), one file each under data/personal/,
    // named by a hash of the wallet (no address in the name). Local only; data/ is git-ignored.
    // Wallet list and settings from the browser (no API keys), so the daily backup can restore them.
    if (kind === 'settings-export' && req.method === 'POST') {
      const v = (await body(req, MAX_BODY)) ?? {};
      if (!Array.isArray(v.wallets)) return send(res, 400, { error: 'wallets missing' });
      const clean = { at: Date.now(), wallets: v.wallets, watched: Array.isArray(v.watched) ? v.watched : [], thresholds: v.thresholds ?? {} };
      await writeFile(join(DATA, 'settings-export.json'), JSON.stringify(clean, null, 2));
      return send(res, 200, { ok: true });
    }
    if (kind.startsWith('personal/')) {
      const id = kind.slice('personal/'.length);
      if (!/^[a-f0-9]{16}$/.test(id)) return send(res, 400, { error: 'bad id' });
      const file = join(DATA, 'personal', `${id}.json`);
      if (req.method === 'GET') {
        try {
          return send(res, 200, JSON.parse(await readFile(file, 'utf8')));
        } catch {
          return send(res, 404, { error: 'none yet' });
        }
      }
      if (req.method === 'PUT') {
        const b = await body(req, PERSONAL_MAX);
        if (!b || b.v !== 1 || !Array.isArray(b.positions) || !Array.isArray(b.pools)) return send(res, 400, { error: 'bad history' });
        await mkdir(join(DATA, 'personal'), { recursive: true });
        await writeFile(file, JSON.stringify(b));
        return send(res, 200, { ok: true });
      }
    }
    // GeckoTerminal through one shared budget and cache (gt-proxy.mjs).
    if (kind.startsWith('gt/') && req.method === 'GET') {
      const gtPath = kind.slice(3);
      if (!allowedPath(gtPath)) return send(res, 400, { error: 'not an allowed GeckoTerminal path' });
      const priority = Math.max(0, Math.min(2, Number(u.searchParams.get('_p') ?? 2) || 0));
      u.searchParams.delete('_p');
      const r = await gt.get(gtPath, u.searchParams.toString(), priority);
      if (r.retryAfterMs !== undefined) res.setHeader('retry-after', String(Math.ceil(r.retryAfterMs / 1000)));
      return send(res, r.status, r.body);
    }
    // Changes waiting (the Changes tab): list, diff and screenshots to look at; merge or discard from the app only.
    if (kind === 'changes' && req.method === 'GET') return send(res, 200, await listChanges(REPO));
    // A position's activity for its card (alerts, verdict and live-call changes, PnL then), from the logs.
    if (kind === 'activity' && req.method === 'GET') {
      const pool = u.searchParams.get('pool') ?? '';
      if (!pool) return send(res, 400, { error: 'pool missing' });
      const [positionLog, alerts] = await Promise.all([readJsonl(FILES['position-log']), readJsonl(FILES['alerts-log'])]);
      return send(res, 200, buildActivity({ positionLog, alerts }, { pool, card: u.searchParams.get('card') ?? '', since: Number(u.searchParams.get('since')) || 0 }));
    }
    // Your real rate (Track record): closed positions from the position log, net SOL per day and per SOL-day.
    if (kind === 'daily-rate' && req.method === 'GET') {
      const days = Math.min(90, Math.max(1, Number(u.searchParams.get('days')) || 7));
      return send(res, 200, dailyRate(await readJsonl(FILES['position-log']), { days }));
    }
    // History (Pool check tab): alerts, checks with their outcomes and position alerts, one page at a time.
    if (kind === 'history' && req.method === 'GET') {
      const p = u.searchParams;
      const num = (k) => (Number.isFinite(Number(p.get(k))) && p.get(k) ? Number(p.get(k)) : undefined);
      const list = (k) => (p.get(k) ? p.get(k).split(',').filter(Boolean) : undefined);
      return send(res, 200, queryHistory(await historyAll(), { from: num('from'), to: num('to'), sources: list('sources'), call: p.get('call') || undefined, outcome: p.get('outcome') || undefined, q: p.get('q') || undefined, before: p.get('before') || undefined, limit: num('limit') }));
    }
    if (kind === 'changes/diff' && req.method === 'GET') {
      try {
        const d = await diffOf(REPO, u.searchParams.get('branch'));
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end(d);
      } catch (e) {
        return send(res, 404, { error: String(e?.message ?? e) });
      }
    }
    if (kind === 'changes/shot' && req.method === 'GET') {
      try {
        const [type, bytes] = await shotOf(REPO, u.searchParams.get('branch'), Number(u.searchParams.get('i')));
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
        return res.end(bytes);
      } catch (e) {
        return send(res, 404, { error: String(e?.message ?? e) });
      }
    }
    if ((kind === 'changes/merge' || kind === 'changes/discard') && req.method === 'POST') {
      if (!fromApp(req)) return send(res, 403, { error: 'Only the app on this machine can do that.' });
      try {
        const b = (await body(req)) ?? {};
        return send(res, 200, kind === 'changes/merge' ? await mergeChange(REPO, b.branch) : await discardChange(REPO, b.branch));
      } catch (e) {
        return send(res, 409, { error: String(e?.message ?? e) });
      }
    }
    if (kind === 'lp-flow-track' && req.method === 'POST') {
      const added = lpFlow.track(await body(req));
      // A new pool gets its first reading now rather than at the next minute.
      for (const p of added) void lpFlow.pollOne(p).catch(() => undefined);
      return send(res, 200, { ok: true });
    }
    if (kind === 'lp-flow-state' && req.method === 'GET') return send(res, 200, lpFlow.read(Number(u.searchParams.get('since')) || 0));
    if (kind === 'gt-stats') return send(res, 200, { ...gt.stats, pausedUntil: gt.pausedUntil, queued: gt.queue.length });
    if (kind in FILES) {
      if (req.method === 'GET') return send(res, 200, await readJsonl(FILES[kind]));
      if (req.method === 'POST') {
        const data = await body(req);
        const rows = (Array.isArray(data) ? data : [data]).filter((r) => r && typeof r === 'object' && r.id);
        if (rows.length) await appendFile(FILES[kind], rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
        return send(res, 200, { appended: rows.length });
      }
    }
    if (kind === 'model') {
      if (req.method === 'GET') {
        try {
          return send(res, 200, JSON.parse(await readFile(MODEL, 'utf8')));
        } catch {
          return send(res, 200, {});
        }
      }
      if (req.method === 'PUT') {
        await writeFile(MODEL, JSON.stringify(await body(req), null, 2));
        return send(res, 200, { ok: true });
      }
    }
    if (kind in USAGE_FILES) {
      const file = USAGE_FILES[kind];
      if (req.method === 'GET') {
        try {
          return send(res, 200, JSON.parse(await readFile(file, 'utf8')));
        } catch {
          return send(res, 200, {});
        }
      }
      if (req.method === 'PUT') {
        const b = await body(req);
        const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
        const u = { periodStart: n(b?.periodStart), credits: n(b?.credits) ?? 0, pausedUntil: n(b?.pausedUntil), pauseReason: typeof b?.pauseReason === 'string' ? b.pauseReason.slice(0, 80) : undefined };
        await writeFile(file, JSON.stringify(u));
        return send(res, 200, { ok: true });
      }
    }
    // Ting reader (server/ting.mjs): status, recent alerts, and the on/off switch.
    if (kind === 'ting' && req.method === 'GET') {
      let status = { state: 'stopped' };
      try {
        status = JSON.parse(await readFile(join(DATA, 'ting-status.json'), 'utf8'));
      } catch {}
      let enabled = false;
      let smartOn = true;
      try {
        const c = JSON.parse(await readFile(join(DATA, 'ting-config.json'), 'utf8'));
        enabled = !!c.enabled;
        smartOn = c.smartLp !== false;
      } catch {}
      // Every stored alert's stats are parsed from its text here (the file itself is never
      // rewritten), with fees-for-age percentiles taken across all of them.
      const all = (await readJsonl(join(DATA, 'ting-alerts.jsonl'))).map((a) => ({ ...a, fields: parseFields(a.text) }));
      const fees = feeTags(all);
      const withStats = all.map((a) => (fees.has(a.id) ? { ...a, fee: fees.get(a.id) } : a));
      // The latest stats per pool / token address, so older Ting checks can show theirs too.
      const byAddress = {};
      for (const a of withStats) for (const ad of a.addresses ?? []) byAddress[ad.address] = { fields: a.fields, fee: a.fee, t: a.t, call: /LP Army/i.test(a.text ?? '') };
      // Smart LP topic alerts, with the smart wallets parsed from the text.
      const smart = (await readJsonl(join(DATA, 'smartlp-alerts.jsonl'))).slice(-50).map((a) => ({ ...a, smart: parseSmartLp(a.text) }));
      return send(res, 200, { ...status, enabled, alerts: withStats.slice(-50), byAddress, smartLp: { ...(status.smartLp ?? { state: 'stopped' }), enabled: smartOn, alerts: smart } });
    }
    if (kind === 'ting-config' && req.method === 'PUT') {
      const b = await body(req);
      let prev = {};
      try {
        prev = JSON.parse(await readFile(join(DATA, 'ting-config.json'), 'utf8'));
      } catch {}
      const next = { enabled: typeof b?.enabled === 'boolean' ? b.enabled : !!prev.enabled, smartLp: typeof b?.smartLp === 'boolean' ? b.smartLp : prev.smartLp !== false };
      await writeFile(join(DATA, 'ting-config.json'), JSON.stringify(next));
      return send(res, 200, { ok: true });
    }
    if (kind === 'health') return send(res, 200, { ok: true, data: DATA });
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: String(e?.message ?? e) });
  }
})
  .on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`Prediction journal: port ${PORT} is already in use (another copy of the app or journal is running). Close it, or the app will journal to the browser instead.`);
    } else console.error('Prediction journal failed:', e.message);
    process.exit(1);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`Prediction journal on http://127.0.0.1:${PORT}, writing to ${DATA}`));

// Daily backup of data/ to the folder in data/backup.json (a minute after start, then checked every 3 hours).
async function backupTick() {
  const dir = await backupDir(DATA);
  if (!dir) return;
  try {
    const r = await backupData({ dataDir: DATA, destDir: dir });
    if (!r.skipped) console.log(`Backup: ${(r.bytes / 1e6).toFixed(1)} MB written (newest ${r.kept} kept).`);
  } catch (e) {
    console.error('Backup failed:', e?.message ?? e);
  }
}
setTimeout(backupTick, 60_000);
setInterval(backupTick, 3 * 3600_000);
