import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialQueue } from '../public/queue.js';
import { rejectsDe } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('Warteschlange: Aufgaben laufen nacheinander in Aufrufreihenfolge, auch wenn die erste länger dauert', async () => {
  const queue = serialQueue();
  const log = [];
  let running = 0;
  let maxRunning = 0;
  const task = (name, ms) => async () => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    log.push(`start ${name}`);
    await sleep(ms);
    log.push(`ende ${name}`);
    running--;
    return name;
  };
  const results = await Promise.all([queue(task('quelle', 40)), queue(task('ziel', 5)), queue(task('dritte', 1))]);
  assert.deepEqual(results, ['quelle', 'ziel', 'dritte']);
  assert.deepEqual(log, ['start quelle', 'ende quelle', 'start ziel', 'ende ziel', 'start dritte', 'ende dritte']);
  assert.equal(maxRunning, 1);
});

test('Warteschlange: ein Fehler blockiert die folgenden Aufgaben nicht und wird dem Aufrufer gemeldet', async () => {
  const queue = serialQueue();
  const failing = queue(async () => {
    await sleep(5);
    throw new Error('kaputt');
  });
  const after = queue(async () => 'weiter');
  await rejectsDe(failing, /kaputt/);
  assert.equal(await after, 'weiter');
  assert.equal(await queue(async () => 'noch eine'), 'noch eine');
});
