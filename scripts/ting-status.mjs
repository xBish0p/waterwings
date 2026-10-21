// `npm run ting-status`: says whether the Ting reader is signed in to Telegram. Prints only your
// first name, never the session, keys or phone number.
import { readFile } from 'node:fs/promises';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { Logger } from 'telegram/extensions/index.js';
import { paths, readKeys } from '../server/ting.mjs';

process.on('unhandledRejection', () => undefined);
const keys = await readKeys();
const session = (await readFile(paths().session, 'utf8').catch(() => '')).trim();
if (!keys) {
  console.log('Not set up: no api_id / api_hash in .env.local. Run `npm run ting-login`.');
  process.exit(1);
}
if (!session) {
  console.log('Not signed in: no saved session. Run `npm run ting-login`.');
  process.exit(1);
}
const client = new TelegramClient(new StringSession(session), keys.apiId, keys.apiHash, { connectionRetries: 3, baseLogger: new Logger('error') });
try {
  await client.connect();
  if (await client.checkAuthorization()) {
    const me = await client.getMe();
    console.log(`Signed in as ${me?.firstName || 'you'}.`);
  } else console.log('Not signed in: the saved session was signed out. Run `npm run ting-login`.');
} catch (e) {
  console.log(`Couldn't reach Telegram right now (${e?.errorMessage ?? e?.message ?? e}). Try again in a minute.`);
} finally {
  await client.disconnect().catch(() => undefined);
  process.exit(0);
}
