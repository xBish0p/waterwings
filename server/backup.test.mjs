import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupData, backupDir } from './backup.mjs';

test('one dated archive a day, the newest 14 kept, settings read from data/backup.json', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ww-backup-'));
  const data = join(root, 'data');
  const dest = join(root, 'dest');
  await mkdir(data);
  await writeFile(join(data, 'predictions.jsonl'), '{"id":1}\n');
  await writeFile(join(data, 'ting.session'), 'secret');
  assert.equal(await backupDir(data), undefined);
  await writeFile(join(data, 'backup.json'), JSON.stringify({ dir: dest }));
  assert.equal(await backupDir(data), dest);
  for (let d = 1; d <= 16; d++) await backupData({ dataDir: data, destDir: dest, now: new Date(Date.UTC(2026, 10, d)) });
  const again = await backupData({ dataDir: data, destDir: dest, now: new Date(Date.UTC(2026, 10, 16)) });
  assert.equal(again.skipped, true);
  const files = (await readdir(dest)).sort();
  assert.equal(files.length, 14);
  assert.equal(files[0], 'waterwings-data-2026-11-03.tgz');
});

test('the Telegram session is never in the archive', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = await mkdtemp(join(tmpdir(), 'ww-backup2-'));
  const data = join(root, 'data');
  await mkdir(data);
  await writeFile(join(data, 'outcomes.jsonl'), '{}\n');
  await writeFile(join(data, 'ting.session'), 'secret');
  const r = await backupData({ dataDir: data, destDir: join(root, 'dest') });
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe') : 'tar';
  const list = execFileSync(tar, ['-tzf', r.file], { encoding: 'utf8' });
  assert.match(list, /outcomes\.jsonl/);
  assert.doesNotMatch(list, /ting\.session/);
});
