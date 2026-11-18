import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffOf, discardChange, fromApp, git, listChanges, mergeChange, reviewOf, shotOf } from './changes.mjs';

async function repo() {
  const dir = await mkdtemp(join(tmpdir(), 'ww-changes-'));
  await git(dir, ['init', '-q', '-b', 'master']);
  await git(dir, ['config', 'user.email', 't@t']);
  await git(dir, ['config', 'user.name', 't']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  await writeFile(join(dir, 'a.txt'), 'one\n');
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-qm', 'start']);
  return dir;
}
async function branch(dir, name, file, text) {
  await git(dir, ['checkout', '-q', '-b', name]);
  await writeFile(join(dir, file), text);
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-qm', `${name} work`]);
  await git(dir, ['checkout', '-q', 'master']);
}
async function note(dir, n) {
  await mkdir(join(dir, '.review'), { recursive: true });
  await writeFile(join(dir, '.review', `${n.branch.replaceAll('/', '__')}.json`), JSON.stringify(n));
}

test('lists branches with a note or a review/ name, not merged ones or plain branches', async () => {
  const dir = await repo();
  try {
    await branch(dir, 'review/x', 'x.txt', 'x\n');
    await branch(dir, 'noted', 'n.txt', 'n\n');
    await branch(dir, 'plain', 'p.txt', 'p\n');
    await note(dir, { branch: 'noted', title: 'Noted change', summary: 'Does a thing', tests: { app: 420, server: 30, at: 1 } });
    const list = await listChanges(dir);
    assert.deepEqual(list.map((c) => c.branch).sort(), ['noted', 'review/x']);
    const n = list.find((c) => c.branch === 'noted');
    assert.equal(n.title, 'Noted change');
    assert.deepEqual(n.files, ['n.txt']);
    assert.equal(n.canMerge, true);
    assert.match(await diffOf(dir, 'noted'), /\+n/);
    await assert.rejects(() => diffOf(dir, 'plain'), /No such change/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('merges by fast-forward only, and refuses when master moved or the folder is dirty', async () => {
  const dir = await repo();
  try {
    await branch(dir, 'review/ok', 'ok.txt', 'ok\n');
    await branch(dir, 'review/old', 'old.txt', 'old\n');
    await writeFile(join(dir, 'a.txt'), 'changed\n');
    await assert.rejects(() => mergeChange(dir, 'review/ok'), /uncommitted/);
    await git(dir, ['checkout', '-q', '--', 'a.txt']);
    assert.equal((await mergeChange(dir, 'review/ok')).merged, 'review/ok');
    assert.equal(await readFile(join(dir, 'ok.txt'), 'utf8'), 'ok\n');
    // master moved past review/old's base, but they touch different files: combined with a merge commit.
    const old = (await listChanges(dir)).find((c) => c.branch === 'review/old');
    assert.equal(old.canMerge, true);
    assert.equal((await mergeChange(dir, 'review/old')).merged, 'review/old');
    assert.equal(await readFile(join(dir, 'old.txt'), 'utf8'), 'old\n');
    assert.equal(await readFile(join(dir, 'ok.txt'), 'utf8'), 'ok\n');
    assert.equal((await listChanges(dir)).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('discards a branch and its note, never master; serves only screenshots the note names', async () => {
  const dir = await repo();
  try {
    await branch(dir, 'review/gone', 'g.txt', 'g\n');
    await writeFile(join(dir, 'shot.png'), Buffer.from([1, 2, 3]));
    await note(dir, { branch: 'review/gone', title: 'G', screenshots: [join(dir, 'shot.png'), join(dir, 'a.txt')] });
    const [type, bytes] = await shotOf(dir, 'review/gone', 0);
    assert.equal(type, 'image/png');
    assert.equal(bytes.length, 3);
    await assert.rejects(() => shotOf(dir, 'review/gone', 1), /No such screenshot/);
    await assert.rejects(() => discardChange(dir, 'master'), /No such change/);
    await discardChange(dir, 'review/gone');
    assert.equal((await git(dir, ['branch', '--list', 'review/gone'])).trim(), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('only the app on this machine may merge or discard', () => {
  assert.equal(fromApp({ headers: { origin: 'http://localhost:4200', 'x-waterwings': '1' } }), true);
  assert.equal(fromApp({ headers: { 'x-waterwings': '1' } }), true);
  assert.equal(fromApp({ headers: { origin: 'https://evil.example', 'x-waterwings': '1' } }), false);
  assert.equal(fromApp({ headers: { origin: 'http://localhost:4200' } }), false);
});

test('refuses, and changes nothing, when a change clashes with one merged before it', async () => {
  const dir = await repo();
  try {
    await branch(dir, 'review/a', 'a.txt', 'from a\n');
    await branch(dir, 'review/b', 'a.txt', 'from b\n');
    await mergeChange(dir, 'review/a');
    const b = (await listChanges(dir)).find((c) => c.branch === 'review/b');
    assert.equal(b.canMerge, false);
    await assert.rejects(() => mergeChange(dir, 'review/b'), /clashes/);
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'from a\n');
    assert.equal((await git(dir, ['status', '--porcelain'])).trim(), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("passes a note's review through only when it has a known verdict", async () => {
  assert.equal(reviewOf(undefined), undefined);
  assert.equal(reviewOf([]), undefined);
  assert.equal(reviewOf({}), undefined);
  assert.equal(reviewOf({ verdict: 'maybe' }), undefined);
  assert.deepEqual(reviewOf({ verdict: 'pass', bugs: [] }), { verdict: 'pass', bugs: [] });
  const dir = await repo();
  try {
    await branch(dir, 'review/r', 'r.txt', 'r\n');
    await note(dir, { branch: 'review/r', title: 'R', review: { verdict: 'fix first', bugs: [{ where: 'a.ts:1', what: 'x' }] } });
    assert.equal((await listChanges(dir))[0].review.verdict, 'fix first');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
