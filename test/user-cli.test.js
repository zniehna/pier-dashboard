import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'dash-cli-'));
const run = (args, password) => {
  const env = { ...process.env, DATA_DIR: dir, LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' };
  delete env.NEW_PASSWORD;
  if (password !== undefined) env.NEW_PASSWORD = password;
  const r = spawnSync(process.execPath, ['scripts/user.js', ...args], { env, cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('scripts/user.js: NEW_PASSWORD folgt den Passwortregeln', () => {
  try {
    for (const [pw, msg] of [['kurz', /mindestens 9/], ['1234567890', /erraten/], ['x'.repeat(600), /zu lang/], ['Mein-Cheffe-Passwort', /Benutzernamen/]]) {
      const r = run(['create', 'cheffe', 'admin'], pw);
      assert.notEqual(r.code, 0, pw.slice(0, 20));
      assert.match(r.out, msg);
    }
    // Nach den Fehlversuchen existiert der Benutzer nicht
    assert.doesNotMatch(run(['list']).out, /cheffe/);

    const ok = run(['create', 'cheffe', 'admin'], 'korrekt-Pferd-Batterie');
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /korrekt-Pferd-Batterie/);

    // Zurücksetzen mit schwachem Passwort wird abgelehnt, mit gutem klappt es
    assert.notEqual(run(['reset', 'cheffe'], 'abc').code, 0);
    assert.equal(run(['reset', 'cheffe'], 'noch-ein-gutes-Passwort').code, 0);

    // Ohne NEW_PASSWORD wird ein Einmal-Passwort erzeugt
    const generated = run(['reset', 'cheffe']);
    assert.equal(generated.code, 0);
    assert.match(generated.out, /[A-Z2-9]{4}(-[A-Z2-9]{4}){3}/);

    // Hilfetext nennt alle Befehle
    const help = run([]);
    assert.notEqual(help.code, 0);
    assert.match(help.out, /adopt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
