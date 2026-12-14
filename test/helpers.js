// Fehlermeldungen sind Schlüssel (HttpError.message); die Tests prüfen den deutschen Text.
import assert from 'node:assert/strict';
import { tr } from '../server/i18n.js';

export const german = (err) => tr('de', err?.message ?? '', err?.params);
const wrap = (expected) => (expected instanceof RegExp ? (err) => { assert.match(german(err), expected); return true; } : expected);
export const throwsDe = (fn, expected, message) => assert.throws(fn, wrap(expected), message);
export const rejectsDe = (promise, expected, message) => assert.rejects(promise, wrap(expected), message);
