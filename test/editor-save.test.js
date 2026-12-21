import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../public/lib.js';

const save = () => api('POST', '/api/bookmarks', {}, { checkSave: true });

for (const [result, message] of [
  [{ ok: true }, 'err.saveReachable'],
  [{ ok: false }, 'err.saveUnconfirmed'],
  [null, 'err.saveUnconfirmed'],
]) {
  test('Speicherantwort fehlt, Erreichbarkeit ' + JSON.stringify(result), async (t) => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      calls.push([url, opts.method ?? 'GET', opts.cache]);
      if (url !== '/healthz' || !result) throw new TypeError('NetworkError');
      return Response.json(result);
    });
    await assert.rejects(save(), { message });
    assert.deepEqual(calls, [
      ['/api/bookmarks', 'POST', undefined],
      ['/healthz', 'GET', 'no-store'],
    ]);
  });
}

test('Erfolg und Serverfehler brauchen keine Verbindungsprüfung', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ page: 1 }));
  assert.deepEqual(await save(), { page: 1 });
  request.mock.mockImplementation(async () => Response.json({ error: 'invalid' }, { status: 400 }));
  await assert.rejects(save(), { message: 'invalid' });
  assert.equal(request.mock.callCount(), 2);
});
