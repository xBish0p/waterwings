// The browser offers to save a "password" whenever a type="password" field has a value and the page
// changes, which kept happening with the API keys during Pool checks. Keys are masked with CSS instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const template = await readFile(new URL('../src/app/app.html', import.meta.url), 'utf8');

test('the app has no password fields', () => {
  assert.doesNotMatch(template, /type="password"/);
});

test('text fields are marked as not for logins or autofill', () => {
  const fields = (template.match(/<(input|textarea)\b[^>]*>/g) ?? []).filter((t) => !t.includes('type="checkbox"'));
  assert.ok(fields.length > 0);
  for (const f of fields) {
    assert.match(f, /autocomplete="off"/);
    assert.match(f, /data-1p-ignore/);
    assert.doesNotMatch(f, /(name|id)="[^"]*(pass|pwd|login|user)/i);
  }
});

test('no form element that the browser could treat as a login submit', () => {
  assert.doesNotMatch(template, /<form\b/);
});
