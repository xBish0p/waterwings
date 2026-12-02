// "Changes waiting": branches Claude finished, for Corey to look over and merge from the app (the Changes tab).
// A branch is listed when it has a review note in .review/<name>.json at the repo root (git-ignored;
// written when the work is ready) or its name starts with "review/", and it isn't merged into master.
// Merge is a fast-forward of master only, on this machine, from the app on localhost; nothing is pushed.
// Discard deletes the branch and its note. data/, .env.local and wallet files are never touched.
import { execFile } from 'node:child_process';
import { readFile, readdir, rm } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

const NAME = /^[A-Za-z0-9._/-]{1,100}$/;
const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_DIFF = 400_000;

export function git(repo, args) {
  return new Promise((ok, fail) =>
    execFile('git', args, { cwd: repo, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (e, stdout, stderr) => (e ? fail(new Error((stderr || e.message).trim())) : ok(stdout))),
  );
}

/**
 * Whether a branch combines with master without a conflict, worked out without touching the folder
 * (git merge-tree on the common base prints conflict markers where both sides changed the same lines).
 */
export async function mergesCleanly(repo, branch) {
  const base = (await git(repo, ['merge-base', 'master', `refs/heads/${branch}`])).trim();
  const out = await git(repo, ['merge-tree', base, 'master', `refs/heads/${branch}`]);
  return !/^\+?<<<<<<< /m.test(out);
}

/** A review from a note: only one with a known verdict counts (anything else shows as not reviewed). */
export function reviewOf(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || (r.verdict !== 'pass' && r.verdict !== 'fix first')) return undefined;
  return r;
}

/** A note's file name for a branch ("review/abc" → "review__abc.json"). */
const noteFile = (repo, branch) => join(repo, '.review', `${branch.replaceAll('/', '__')}.json`);

async function notes(repo) {
  const dir = join(repo, '.review');
  const out = new Map();
  let files;
  try {
    files = await readdir(dir);
  } catch {
    return out;
  }
  for (const f of files.filter((f) => f.endsWith('.json'))) {
    try {
      const n = JSON.parse(await readFile(join(dir, f), 'utf8'));
      if (typeof n.branch === 'string' && NAME.test(n.branch)) out.set(n.branch, n);
    } catch {
      // A broken note is skipped.
    }
  }
  return out;
}

/** The branches waiting, newest first, with what changed. */
export async function listChanges(repo) {
  const ns = await notes(repo);
  const branches = (await git(repo, ['for-each-ref', '--format=%(refname:short)|%(committerdate:unix)', 'refs/heads'])).trim().split('\n').filter(Boolean).map((l) => l.split('|'));
  const out = [];
  for (const [name, at] of branches) {
    if (name === 'master' || !(ns.has(name) || name.startsWith('review/'))) continue;
    const ahead = Number((await git(repo, ['rev-list', '--count', `master..refs/heads/${name}`])).trim());
    if (!ahead) continue;
    const behind = Number((await git(repo, ['rev-list', '--count', `refs/heads/${name}..master`])).trim());
    const stat = (await git(repo, ['diff', '--shortstat', `master...refs/heads/${name}`])).trim();
    const files = (await git(repo, ['diff', '--name-only', `master...refs/heads/${name}`])).trim().split('\n').filter(Boolean);
    const n = ns.get(name) ?? {};
    out.push({
      branch: name,
      title: String(n.title ?? name),
      summary: String(n.summary ?? ''),
      outcome: String(n.outcome ?? ''),
      review: reviewOf(n.review),
      tests: n.tests ?? undefined,
      shots: Array.isArray(n.screenshots) ? n.screenshots.length : 0,
      commits: ahead,
      behind,
      // Behind master (another change went in first): still mergeable when the two don't clash.
      canMerge: behind === 0 || (await mergesCleanly(repo, name)),
      stat,
      files,
      at: Number(at) * 1000,
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

async function known(repo, branch) {
  if (!NAME.test(branch ?? '') || branch === 'master') return false;
  return (await listChanges(repo)).some((c) => c.branch === branch);
}

export async function diffOf(repo, branch) {
  if (!(await known(repo, branch))) throw new Error('No such change waiting.');
  const d = await git(repo, ['diff', '--no-color', `master...refs/heads/${branch}`]);
  return d.length > MAX_DIFF ? d.slice(0, MAX_DIFF) + '\n… (diff cut short)' : d;
}

/** A screenshot listed in the branch's note: [content type, bytes]. Only image files the note names. */
export async function shotOf(repo, branch, i) {
  const n = (await notes(repo)).get(branch);
  const p = n?.screenshots?.[i];
  const type = p && IMAGE[extname(p).toLowerCase()];
  if (!type) throw new Error('No such screenshot.');
  return [type, await readFile(resolve(p))];
}

/** Fast-forwards master to the branch. Refuses unless master is checked out here, clean, and hasn't moved. */
export async function mergeChange(repo, branch) {
  if (!(await known(repo, branch))) throw new Error('No such change waiting.');
  const head = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (head !== 'master') throw new Error(`This copy has ${head} checked out, not master: merge from the main app folder.`);
  const dirty = (await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim();
  if (dirty) throw new Error('There are uncommitted changes in the app folder; nothing was merged.');
  const behind = Number((await git(repo, ['rev-list', '--count', `refs/heads/${branch}..master`])).trim());
  if (!behind) {
    await git(repo, ['merge', '--ff-only', `refs/heads/${branch}`]);
    return { merged: branch, head: (await git(repo, ['rev-parse', '--short', 'HEAD'])).trim() };
  }
  // Another change went in first: combine the two with a merge commit, unless they clash.
  if (!(await mergesCleanly(repo, branch))) throw new Error('This change clashes with one merged since; it needs bringing up to date first (ask Claude).');
  try {
    await git(repo, ['merge', '--no-ff', '--no-edit', `refs/heads/${branch}`]);
  } catch (e) {
    await git(repo, ['merge', '--abort']).catch(() => undefined);
    throw new Error(`Couldn't combine it with master (nothing was changed): ${String(e?.message ?? e).slice(0, 200)}`, { cause: e });
  }
  return { merged: branch, head: (await git(repo, ['rev-parse', '--short', 'HEAD'])).trim() };
}

/** Deletes the branch and its note (not master, not one checked out anywhere). */
export async function discardChange(repo, branch) {
  if (!(await known(repo, branch))) throw new Error('No such change waiting.');
  await git(repo, ['branch', '-D', branch]);
  await rm(noteFile(repo, branch), { force: true });
  return { discarded: branch };
}

/** Only the app itself, on this machine: no Origin from elsewhere, and the app's own header. */
export function fromApp(req) {
  const origin = req.headers.origin;
  const okOrigin = !origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return okOrigin && req.headers['x-waterwings'] === '1';
}
