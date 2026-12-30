import test from 'node:test';
import assert from 'node:assert';
import { checkStock, calculateTotal, createReservation } from './app.js';

test('checkStock returns available for stocked treatment', () => {
  const result = checkStock('tomato_early_blight', 5);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.available, true);
  assert.strictEqual(result.sprayable, true);
});

test('checkStock handles non-sprayable treatment', () => {
  const result = checkStock('healthy_tomato', 1);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.sprayable, false);
  assert.ok(result.advisory);
});

test('checkStock rejects unknown treatment ID', () => {
  const result = checkStock('not_a_treatment', 1);
  assert.strictEqual(result.ok, false);
});

test('calculateTotal uses integer paise math', () => {
  const result = calculateTotal(5, 45000);
  assert.strictEqual(result.totalPaise, 225000);
  assert.strictEqual(result.formatted, '₹2250.00');
});

test('calculateTotal handles fractional paise correctly', () => {
  const result = calculateTotal(3, 32550);
  assert.strictEqual(result.totalPaise, 97650);
  assert.strictEqual(result.totalRupees, 976);
  assert.strictEqual(result.totalPaiseRemainder, 50);
});

test('createReservation succeeds for valid sprayable treatment', () => {
  const result = createReservation(
    'tomato_early_blight',
    2,
    'anon-test-token',
    'MAIN',
    1700000000000
  );
  assert.strictEqual(result.ok, true);
  assert.ok(result.hold_code.startsWith('COOP-'));
  assert.strictEqual(result.anonymous_ref, 'anon-test-token');
});

test('createReservation fails for non-sprayable treatment', () => {
  const result = createReservation(
    'healthy_tomato',
    1,
    'anon-test-token',
    'MAIN',
    1700000000000
  );
  assert.strictEqual(result.ok, false);
});
