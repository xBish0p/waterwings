// Daily backup of data/ to a folder you choose (data/backup.json: { "dir": "..." }), as one dated
// .tgz per day, keeping the newest 14. The Telegram session never goes in. Local copy only: where
// the folder syncs to (e.g. Google Drive) is up to you.
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const PREFIX = 'waterwings-data-';
/** Never copied: the Telegram session (a login), and half-written files. */
const EXCLUDE = ['ting.session', '*.part'];

function run(cmd, args) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', fail);
    p.on('close', (code) => (code === 0 ? ok() : fail(new Error(`${cmd} exited ${code}: ${err.slice(0, 200)}`))));
  });
}

/** The backup folder from data/backup.json, or undefined when none is set. */
export async function backupDir(dataDir) {
  try {
    const c = JSON.parse(await readFile(join(dataDir, 'backup.json'), 'utf8'));
    return typeof c.dir === 'string' && c.dir.trim() ? c.dir.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Windows' own tar (bsdtar) understands C:\ paths; a Git Bash tar on the PATH doesn't. */
const TAR = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe') : 'tar';

/** Today's backup, unless it's already there; then only the newest `keep` are kept. */
export async function backupData({ dataDir, destDir, keep = 14, now = new Date(), tar = TAR }) {
  const day = now.toISOString().slice(0, 10);
  const file = join(destDir, `${PREFIX}${day}.tgz`);
  try {
    await stat(file);
    return { skipped: true, file };
  } catch {}
  await mkdir(destDir, { recursive: true });
  const part = `${file}.part`;
  await run(tar, ['-czf', part, ...EXCLUDE.flatMap((x) => ['--exclude', x]), '-C', dataDir, '.']);
  await rename(part, file);
  const names = (await readdir(destDir)).filter((n) => n.startsWith(PREFIX) && n.endsWith('.tgz')).sort();
  for (const old of names.slice(0, Math.max(0, names.length - keep))) await rm(join(destDir, old), { force: true });
  return { file, bytes: (await stat(file)).size, kept: Math.min(keep, names.length) };
}
