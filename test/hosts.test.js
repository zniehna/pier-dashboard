import test from 'node:test';
import assert from 'node:assert/strict';
import { hostAllowed } from '../server/hosts.js';

test('Host-Prüfung', () => {
  assert.ok(hostAllowed('localhost:5005'));
  assert.ok(hostAllowed('192.168.1.5:5005'));
  assert.ok(hostAllowed('[::1]:5005'));
  assert.ok(!hostAllowed('evil.example.com'));
  assert.ok(!hostAllowed(undefined));
  assert.ok(hostAllowed('Dash.Example.com', ['dash.example.com']));
  assert.ok(hostAllowed('dash.example.org', ['*.example.org']));
  assert.ok(hostAllowed('example.org', ['*.example.org']));
  assert.ok(!hostAllowed('evilexample.org', ['*.example.org']));
});
