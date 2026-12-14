import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { hasLocale, localeList, pickLanguage, tr } from '../server/i18n.js';

const DIR = new URL('../public/locales/', import.meta.url);
const load = (f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8'));

test('Sprachdateien: jede hat einen Namen und dieselben Schlüssel wie en', () => {
  const en = load('en.json');
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.json'))) {
    const data = load(f);
    assert.ok(data._name, `${f}: _name fehlt`);
    assert.deepEqual(Object.keys(data).sort(), Object.keys(en).sort(), f);
  }
});

test('Platzhalter stimmen in allen Sprachen überein', () => {
  const ph = (s) => (String(s).match(/\{\w+\}/g) ?? []).sort().join();
  const en = load('en.json');
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.json'))) {
    const data = load(f);
    for (const k of Object.keys(en)) assert.equal(ph(data[k]), ph(en[k]), `${f}: ${k}`);
  }
});

test('pickLanguage und tr: Auswahl, Rückfall auf en, Schlüssel bleibt sichtbar', () => {
  assert.equal(pickLanguage('de', ''), 'de');
  assert.equal(pickLanguage('auto', 'de-DE,de;q=0.9,en;q=0.5'), 'de');
  assert.equal(pickLanguage('auto', 'fr-FR'), 'en');
  assert.equal(pickLanguage('auto', undefined), 'en');
  assert.equal(pickLanguage('xx', ''), 'en');
  assert.equal(tr('en', 'err.notFound'), load('en.json')['err.notFound']);
  assert.equal(tr('de', 'gibt.es.nicht'), 'gibt.es.nicht');
  assert.ok(hasLocale('de') && hasLocale('en') && !hasLocale('xx'));
  assert.deepEqual(localeList().map((l) => l.code).sort(), ['de', 'en']);
});
