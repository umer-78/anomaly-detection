// The page itself: the parts its scripts reach for exist, every control has a name, and every file it needs is here.
// Run with: node --test tests/web/*.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const docs = new URL('../../docs/', import.meta.url);
const read = (name) => readFileSync(new URL(name, docs), 'utf8');
const html = read('index.html');
const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const scripts = readdirSync(docs).filter((name) => name.endsWith('.js') && !name.startsWith('fx'));
const all = (pattern, text) => [...text.matchAll(pattern)].map((match) => match[1]);

test('every part the app asks for by name is on the page', () => {
  const app = read('app.js');
  const onPage = new Set([...all(/\bid="([^"]+)"/g, html), ...all(/\bid: ['"]([\w-]+)['"]/g, app)]);
  const asked = new Set(all(/\$\(\s*['"]#([\w-]+)/g, app));
  assert.ok(asked.size > 5, 'the app looks for its parts by id');
  const made = all(/\bid: `([\w-]+)\$\{/g, app); // ids the app builds itself, like `dial-${name}`
  const missing = [...asked].filter((id) => !onPage.has(id) && !made.some((start) => id.startsWith(start)));
  assert.deepEqual(missing, []);
});

test('ids are used once', () => {
  const ids = all(/\bid="([^"]+)"/g, html);
  assert.deepEqual(
    ids.filter((id, i) => ids.indexOf(id) !== i),
    [],
  );
});

test('every input and select has a name for screen readers', () => {
  const labelled = new Set(all(/<label[^>]*\bfor="([^"]+)"/g, main));
  const wrapped = all(/<label[^>]*>([\s\S]*?)<\/label>/g, main).join(' ');
  for (const tag of main.match(/<(?:input|select|textarea)\b[^>]*>/g) || []) {
    const id = /\bid="([^"]+)"/.exec(tag)?.[1];
    assert.ok(/aria-label/.test(tag) || labelled.has(id) || wrapped.includes(tag), `${tag} has no label`);
  }
});

test('one h1, and no heading level is skipped', () => {
  const levels = all(/<h([1-6])\b/g, html).map(Number);
  assert.equal(levels.filter((level) => level === 1).length, 1);
  levels.reduce((above, level) => {
    assert.ok(level <= above + 1, `h${level} follows h${above}`);
    return level;
  }, 0);
});

test('every file the page and its scripts load is in the repo', () => {
  const local = all(/(?:src|href)="([^"#:?]+)"/g, html).filter((path) => !path.startsWith('/') && path !== './');
  const imported = scripts.flatMap((name) => all(/(?:from|import\()\s*['"]\.\/([^'"]+)['"]/g, read(name)));
  const data = scripts.flatMap((name) => all(/['"](data\/[\w./-]+\.\w+)['"]/g, read(name)));
  for (const path of new Set([...local, ...imported, ...data]))
    assert.ok(existsSync(new URL(path, docs)), `${path} is missing`);
});

test('the page says what it is before any script runs', () => {
  assert.match(html, /<title>[^<]{10,}<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]{50,}"/);
  assert.match(html, /<noscript>/);
});
