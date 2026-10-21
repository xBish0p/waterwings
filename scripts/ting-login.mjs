// One-time Telegram sign-in for the Ting reader: `npm run ting-login`.
//
// You need your own api_id and api_hash from https://my.telegram.org -> API development tools.
// They are saved to .env.local (git-ignored). Then sign in by scanning a QR code with Telegram on
// your phone (Settings -> Devices -> Link Desktop Device), or with your phone number and the code
// Telegram sends you. A 2-step verification password, if you have one, is asked for and never
// saved. The session is saved to data/ting.session (git-ignored); revoke it any time in Telegram
// (Settings -> Devices) or by deleting that file.
//
// Telegram sometimes answers "-500 No workers running" or times out right after moving you to your
// home data center. That's temporary: this retries with backoff, and if the sign-in went through
// on Telegram's side before the error, it keeps that session instead of asking again.
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { Writable } from 'node:stream';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { Logger } from 'telegram/extensions/index.js';
import qrcode from 'qrcode-terminal';
import { isTransient, paths, readKeys } from '../server/ting.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV = join(ROOT, '.env.local');
// Output goes through a switchable stream so the 2-step password can be typed without echoing it.
let muted = false;
const out = new Writable({
  write(chunk, enc, cb) {
    if (!muted) output.write(chunk, enc);
    cb();
  },
});
const rl = createInterface({ input, output: out, terminal: !!input.isTTY });
const ask = (q) => rl.question(q);
/** Asks without showing what's typed (nothing is echoed, not even asterisks). */
async function askHidden(q) {
  output.write(q);
  muted = true;
  try {
    return await rl.question('');
  } finally {
    muted = false;
    output.write('\n');
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GramJS can reject from its receive loop after a data-center switch; don't let that kill the
// script before the session is saved.
let lastBackgroundError;
process.on('unhandledRejection', (e) => {
  lastBackgroundError = e;
  if (!isTransient(e)) console.error('Telegram error:', e?.message ?? e);
});

let keys = await readKeys(ENV);
if (!keys) {
  console.log('Get your api_id and api_hash at https://my.telegram.org -> API development tools.');
  const apiId = Number(await ask('api_id: '));
  const apiHash = (await askHidden('api_hash (hidden as you type): ')).trim();
  if (!apiId || !apiHash) throw new Error('Both api_id and api_hash are needed.');
  let env = '';
  try {
    env = await readFile(ENV, 'utf8');
  } catch {}
  env = env.replace(/^TG_API_(ID|HASH)=.*\n?/gm, '') + `TG_API_ID=${apiId}\nTG_API_HASH=${apiHash}\n`;
  await writeFile(ENV, env);
  keys = { apiId, apiHash };
  console.log('Saved to .env.local (not committed to git).');
}

const how = (await ask('Sign in with [q]r code (scan with your phone) or [p]hone number? [q] ')).trim().toLowerCase();
const password = async (hint) => askHidden(`Two-step verification password${hint ? ` (hint: ${hint})` : ''} (hidden as you type): `);
const files = paths();
await mkdir(files.dir, { recursive: true });

/** Saves the session if this client is signed in; returns the first name or undefined. */
async function saveIfSignedIn(client) {
  try {
    if (!client.connected) await client.connect();
    if (!(await client.checkAuthorization())) return undefined;
    const me = await client.getMe();
    await writeFile(files.session, client.session.save());
    return me?.firstName || 'you';
  } catch {
    return undefined;
  }
}

let name;
const delays = [2000, 4000, 8000, 16000];
// One client for all attempts, so a sign-in that completed before an error is kept.
const client = new TelegramClient(new StringSession(''), keys.apiId, keys.apiHash, {
  connectionRetries: 5,
  deviceModel: 'LP Close Advisor reader',
  appVersion: '1.0',
  baseLogger: new Logger('error'),
});
for (let attempt = 0; attempt <= delays.length && !name; attempt++) {
  try {
    if (!client.connected) await client.connect();
    name = await saveIfSignedIn(client);
    if (name) break;
    if (how.startsWith('p')) {
      await client.start({
        phoneNumber: async () => (await ask('Phone number (international format, e.g. +1...): ')).trim(),
        phoneCode: async () => (await askHidden('Code Telegram sent you (hidden as you type): ')).trim(),
        password,
        onError: async (e) => {
          throw e;
        },
      });
    } else {
      if (attempt > 0) console.log('\nTelegram needs a fresh code. Scan the new one below.');
      await client.signInUserWithQrCode(keys, {
        qrCode: async ({ token }) => {
          console.log('\nIn Telegram on your phone: Settings -> Devices -> Link Desktop Device, then scan:\n');
          qrcode.generate(`tg://login?token=${Buffer.from(token).toString('base64url')}`, { small: true });
        },
        password,
        onError: async (e) => {
          throw e;
        },
      });
    }
    name = await saveIfSignedIn(client);
  } catch (e) {
    // The sign-in may already have gone through on Telegram's side: keep it if so.
    name = await saveIfSignedIn(client);
    if (name) break;
    if (!isTransient(e) && !isTransient(lastBackgroundError)) {
      console.error(`\nSign-in failed: ${e?.message ?? e}`);
      break;
    }
    if (attempt === delays.length) break;
    console.log(`\nTelegram is busy (${e?.errorMessage ?? e?.message ?? 'temporary error'}). Retrying in ${delays[attempt] / 1000}s...`);
    await sleep(delays[attempt]);
  }
}

if (name) console.log(`\nSigned in as ${name}. Run npm start and press Turn on next to Ting.`);
else console.log('\nNot signed in. Wait a minute and run `npm run ting-login` again.');
await client.disconnect().catch(() => undefined);
rl.close();
process.exit(name ? 0 : 1);
