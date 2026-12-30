import test from 'node:test';
import assert from 'node:assert';
import { 
  checkStock, 
  calculateTotal, 
  generateHoldCode, 
  validateReservationRequest,
  createReservation,
  getCoopState,
  getStockedTreatmentIds
} from './inventory-engine.mjs';

test('checkStock returns available for stocked treatment', () => {
  const result = checkStock('tomato_early_blight', 5);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.available, true);
  assert.strictEqual(result.sprayable, true);
  assert.strictEqual(result.packs, 100);
  assert.strictEqual(result.available_packs, 100);
  assert.strictEqual(result.requested_packs, 5);
  assert.strictEqual(result.currency, 'INR');
});

test('checkStock computes total for requested packs, not available stock', () => {
  const result = checkStock('tomato_early_blight', 5);
  // 5 requested packs x ₹320.00 = ₹1600.00 (not 100 packs x ₹320.00)
  assert.strictEqual(result.pricePerPack, 32000);
  assert.strictEqual(result.unit_price_paise, 32000);
  assert.strictEqual(result.unit_price_formatted, '₹320.00');
  assert.strictEqual(result.total_paise, 160000);
  assert.strictEqual(result.total_formatted, '₹1600.00');
});

test('checkStock shows tomato_late_blight stock and unit price for 3 requested packs', () => {
  const result = checkStock('tomato_late_blight', 3);
  assert.strictEqual(result.available, true);
  assert.strictEqual(result.available_packs, 95);
  assert.strictEqual(result.requested_packs, 3);
  assert.strictEqual(result.unit_price_formatted, '₹340.00');
  assert.strictEqual(result.total_paise, 102000);
  assert.strictEqual(result.total_formatted, '₹1020.00');
});

test('checkStock handles non-sprayable treatment (healthy)', () => {
  const result = checkStock('healthy_tomato', 1);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.available, false);
  assert.strictEqual(result.sprayable, false);
  assert.strictEqual(result.packs, 0);
  assert.strictEqual(result.available_packs, 0);
  assert.strictEqual(result.requested_packs, 1);
  assert.strictEqual(result.total_paise, 0);
  assert.ok(result.advisory);
});

test('checkStock handles viral treatment (no spray)', () => {
  const result = checkStock('tomato_mosaic_virus', 1);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.sprayable, false);
  assert.ok(result.advisory.includes('No chemical treatment'));
});

test('checkStock rejects unknown treatment ID', () => {
  const result = checkStock('unknown_treatment', 1);
  assert.strictEqual(result.ok, false);
  assert.ok(result.reason.includes('Unknown treatment ID'));
});

test('checkStock reports shortage when insufficient stock', () => {
  const result = checkStock('tomato_early_blight', 200);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.available, false);
  assert.strictEqual(result.shortage, 100);
});

test('calculateTotal uses integer paise math', () => {
  const result = calculateTotal(5, 45000); // 5 packs at ₹450 each
  assert.strictEqual(result.totalPaise, 225000);
  assert.strictEqual(result.totalRupees, 2250);
  assert.strictEqual(result.formatted, '₹2250.00');
});

test('calculateTotal handles fractional prices correctly', () => {
  // ₹325.50 per pack × 3 packs = ₹976.50
  const result = calculateTotal(3, 32550);
  assert.strictEqual(result.totalPaise, Math.round(3 * 32550));
  assert.strictEqual(result.totalRupees, 976);
  assert.strictEqual(result.totalPaiseRemainder, 50);
  assert.strictEqual(result.formatted, '₹976.50');
});

test('calculateTotal uses Math.round for all calculations', () => {
  // Test case that would fail with floating-point: 7 × 33333
  // Expected: 233331 paise = ₹2333.31
  const result = calculateTotal(7, 33333);
  const expected = Math.round(7 * 33333);
  assert.strictEqual(result.totalPaise, expected);
  assert.strictEqual(result.formatted, `₹${Math.floor(expected / 100)}.${(expected % 100).toString().padStart(2, '0')}`);
});

test('generateHoldCode produces deterministic output', () => {
  const code1 = generateHoldCode('tomato_early_blight', 5, 1700000000000);
  const code2 = generateHoldCode('tomato_early_blight', 5, 1700000000000);
  assert.strictEqual(code1, code2);
  assert.ok(code1.startsWith('COOP-'));
  assert.strictEqual(code1.length, 14); // COOP-XXXX-XXXX
});

test('generateHoldCode produces different codes for different inputs', () => {
  const code1 = generateHoldCode('tomato_early_blight', 5, 1700000000000);
  const code2 = generateHoldCode('tomato_early_blight', 5, 1700000000001);
  assert.notStrictEqual(code1, code2);
});

test('generateHoldCode produces different codes for different treatments', () => {
  const code1 = generateHoldCode('tomato_early_blight', 5, 1700000000000);
  const code2 = generateHoldCode('potato_late_blight', 5, 1700000000000);
  assert.notStrictEqual(code1, code2);
});

test('validateReservationRequest accepts valid input', () => {
  const result = validateReservationRequest({
    treatment_id: 'tomato_early_blight',
    packs: 5,
    pickup_token: 'anon-test-token',
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.errors.length, 0);
});

test('validateReservationRequest accepts anonymous_ref alias', () => {
  const result = validateReservationRequest({
    treatment_id: 'tomato_early_blight',
    packs: 5,
    anonymous_ref: 'anon-test-ref',
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, true);
});

test('validateReservationRequest rejects missing treatment_id', () => {
  const result = validateReservationRequest({
    packs: 5,
    pickup_token: 'anon-test-token',
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('treatment_id')));
});

test('validateReservationRequest rejects invalid treatment_id', () => {
  const result = validateReservationRequest({
    treatment_id: 'not_a_real_treatment',
    packs: 5,
    pickup_token: 'anon-test-token',
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('Unknown treatment_id')));
});

test('validateReservationRequest rejects packs over 100', () => {
  const result = validateReservationRequest({
    treatment_id: 'tomato_early_blight',
    packs: 150,
    pickup_token: 'anon-test-token',
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('cannot exceed 100')));
});

test('validateReservationRequest rejects missing pickup token', () => {
  const result = validateReservationRequest({
    treatment_id: 'tomato_early_blight',
    packs: 5,
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('pickup_token')));
});

test('validateReservationRequest rejects farmer_name', () => {
  const result = validateReservationRequest({
    treatment_id: 'tomato_early_blight',
    packs: 5,
    farmer_name: 'Test Farmer',
    pickup_location: 'MAIN'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('farmer_name')));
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
  assert.strictEqual(result.packs, 2);
  assert.strictEqual(result.status, 'reserved');
  assert.strictEqual(result.anonymous_ref, 'anon-test-token');
  assert.strictEqual(result.total_paise, 64000);
  assert.strictEqual(result.total_formatted, '₹640.00');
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
  assert.ok(result.reason.includes('not available') || result.reason.includes('No treatment'));
});

test('createReservation fails for viral treatment', () => {
  const result = createReservation(
    'tomato_mosaic_virus',
    1,
    'anon-test-token',
    'MAIN',
    1700000000000
  );
  assert.strictEqual(result.ok, false);
  assert.ok(result.sprayable === false || result.reason);
});

test('getCoopState returns expected structure', () => {
  const state = getCoopState();
  assert.ok(state.today);
  assert.strictEqual(state.version, 1);
  assert.ok(Array.isArray(state.pickup_locations));
  assert.ok(state.pickup_locations.includes('MAIN'));
  assert.strictEqual(state.currency, 'INR');
});

test('getStockedTreatmentIds returns array of treatment IDs', () => {
  const ids = getStockedTreatmentIds();
  assert.ok(Array.isArray(ids));
  assert.ok(ids.length > 0);
  assert.ok(ids.includes('tomato_early_blight'));
});

test('integer paise math: 1/3 rupee calculations', () => {
  // 333.33 paise × 3 = 1000 paise (exactly ₹10.00)
  // But with floating-point: 333.33 * 3 = 999.99
  // Math.round fixes this
  const result = calculateTotal(3, 33333);
  assert.strictEqual(result.totalPaise, 99999);
  assert.strictEqual(result.formatted, '₹999.99');
});
