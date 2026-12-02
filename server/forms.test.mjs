// The browser offers to save a "password" whenever a type="password" field has a value and the page
// changes, which kept happening with the API keys during Pool checks. Keys are masked with CSS instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const template = await readFile(new URL('../src/app/app.html', import.meta.url), 'utf8');

// The markup lives in many component templates now: check every one under src/app.
const appDir = new URL('../src/app/', import.meta.url);
const htmlFiles = (await readdir(appDir, { recursive: true })).filter((f) => f.endsWith('.html'));
const all = (await Promise.all(htmlFiles.map((f) => readFile(new URL(f.replaceAll('\\', '/'), appDir), 'utf8')))).join('\n');

test('the app has no password fields', () => {
  assert.doesNotMatch(all, /type="password"/);
});

test('text fields are marked as not for logins or autofill', () => {
  const fields = (all.match(/<(input|textarea)\b[^>]*>/g) ?? []).filter((t) => !t.includes('type="checkbox"'));
  assert.ok(fields.length > 0);
  for (const f of fields) {
    assert.match(f, /autocomplete="off"/);
    assert.match(f, /data-1p-ignore/);
    assert.doesNotMatch(f, /(name|id)="[^"]*(pass|pwd|login|user)/i);
  }
});

test('no form element that the browser could treat as a login submit', () => {
  // The search box's one-field form (Enter to check) predates this test reaching it: its single field
  // carries every no-autofill marker, which the test above checks.
  const forms = all.match(/<form\b[^>]*>/g) ?? [];
  assert.deepEqual(forms, ['<form class="flex items-center gap-2" (submit)="$event.preventDefault(); run()">']);
});

// The Settings tab's markup lives in its components (src/app/settings/, WP-4d).
const settingsDir = new URL('../src/app/settings/', import.meta.url);
const settingsFiles = (await readdir(settingsDir)).filter((f) => f.endsWith('.html'));
const settingsTemplates = Object.fromEntries(await Promise.all(settingsFiles.map(async (f) => [f, await readFile(new URL(f, settingsDir), 'utf8')])));

test('Settings opens with the Appearance section (theme, base colour; the card layout switch is retired)', () => {
  assert.match(template, /hlmTabsContent="settings"[^]*<app-settings-tab \/>/);
  const tab = settingsTemplates['settings-tab.html'];
  const appearance = tab.indexOf('<app-appearance-settings />');
  assert.ok(appearance > 0 && appearance === tab.search(/<app-(?!changes-panel)[a-z-]+ /));
  assert.ok(appearance < tab.indexOf('id="wallets-settings"'));
  const box = settingsTemplates['appearance-settings.html'];
  const block = box.slice(box.indexOf('aria-label="Appearance"'), box.indexOf('</section>'));
  assert.ok(box.indexOf('<section') === box.indexOf('<section hlmCard aria-label="Appearance"'));
  assert.match(block, /selectId="base-color"/);
  assert.doesNotMatch(template, /card-layout/);
  for (const t of Object.values(settingsTemplates)) assert.doesNotMatch(t, /card-layout/);
});

test('Settings text fields are marked as not for logins or autofill, with no password fields or forms', () => {
  const all = Object.values(settingsTemplates).join('\n');
  assert.doesNotMatch(all, /type="password"/);
  assert.doesNotMatch(all, /<form\b/);
  const fields = (all.match(/<(input|textarea)\b[^>]*>/g) ?? []).filter((t) => !t.includes('type="checkbox"'));
  assert.ok(fields.length > 0);
  for (const f of fields) {
    assert.match(f, /autocomplete="off"/);
    assert.match(f, /data-1p-ignore/);
    assert.doesNotMatch(f, /(name|id)="[^"]*(pass|pwd|login|user)/i);
  }
});
