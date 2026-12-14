import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEmergencyHtml } from '../server/notfall.js';

const data = {
  title: 'Mein <Dash>',
  page: 'Start',
  date: '2026-12-14',
  apps: [
    { name: 'Proxmox & Co', url: '192.168.1.10:8006', url_ext: '', description: 'VMs <b>' },
    { name: 'HA', url: 'http://ha.lan:8123', url_ext: 'ha.example.com', description: '' },
    { name: 'Böse', url: 'javascript:alert(1)', url_ext: 'data:text/html,x', description: '' },
  ],
  categories: [
    { name: 'News "heute"', bookmarks: [{ name: 'DLF', url: 'https://deutschlandfunk.de' }, { name: 'X', url: 'file:///etc/passwd' }] },
    { name: 'Leer', bookmarks: [{ name: 'nix', url: 'intent://x' }] },
  ],
};

test('Notfall-Datei: eigenständig, ohne Skripte, mit beiden Adressen', () => {
  const html = buildEmergencyHtml(data);
  assert.match(html, /^<!DOCTYPE html>/);
  assert.ok(!/<script|<link|<img|src=/i.test(html));
  // beide Adressen: Hauptlink extern (Weltkugel), danach Haus-Symbol mit der lokalen Adresse
  assert.match(html, /<a href="https:\/\/ha\.example\.com"><svg[^>]*>.*?<\/svg>HA<\/a><a class="o" href="http:\/\/ha\.lan:8123"/);
  // nur lokal: ein Link mit Haus, ohne Zusatztext
  assert.match(html, /<a href="https:\/\/192\.168\.1\.10:8006"[^>]*><svg[^>]*><path d="M4 11/);
  assert.ok(!html.includes('nur im Heimnetz'));
  assert.ok(html.includes('title="VMs &lt;b&gt;"'));
  assert.ok(html.includes('<a href="https://deutschlandfunk.de">DLF</a>'));
});

test('Notfall-Datei: Fremdes wird maskiert, unsichere Adressen fallen weg', () => {
  const html = buildEmergencyHtml(data);
  assert.ok(html.includes('Mein &lt;Dash&gt;') && html.includes('News &quot;heute&quot;'));
  for (const bad of ['javascript:', 'data:', 'file:', 'intent:', 'Böse', '>Leer<']) assert.ok(!html.includes(bad), bad);
});
