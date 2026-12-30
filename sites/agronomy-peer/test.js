import test from 'node:test';
import assert from 'node:assert';
import { calculateDosage } from './app.js';
import { registerActions } from './site-actions.js';

test('calculateDosage returns correct pesticide dosage for rust', () => {
  const result = calculateDosage('rust', 10, 'pesticide');
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.dosage.rate_l_per_ha, 1.5);
  assert.strictEqual(result.dosage.total_liters, 15);
  assert.strictEqual(result.dosage.pre_harvest_interval_days, 14);
});

test('calculateDosage returns correct organic dosage for blight', () => {
  const result = calculateDosage('blight', 5, 'organic');
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.dosage.rate_l_per_ha, 4.0);
  assert.strictEqual(result.dosage.total_liters, 20);
  assert.strictEqual(result.dosage.pre_harvest_interval_days, 7);
});

test('calculateDosage handles mosaic_virus with note', () => {
  const result = calculateDosage('mosaic_virus', 10, 'pesticide');
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.dosage.rate_l_per_ha, 0);
  assert.ok(result.note);
});

test('calculateDosage handles healthy condition', () => {
  const result = calculateDosage('healthy', 10, 'pesticide');
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.dosage.rate_l_per_ha, 0);
  assert.strictEqual(result.note, 'No treatment needed');
});

test('calculateDosage rejects unknown condition', () => {
  const result = calculateDosage('unknown_disease', 10, 'pesticide');
  assert.strictEqual(result.ok, false);
});

test('calculateDosage calculates correct total for decimal area', () => {
  const result = calculateDosage('rust', 2.5, 'pesticide');
  assert.strictEqual(result.dosage.total_liters, 3.75);
});

test('calculate_dosage action accepts Cedar Apple Rust label in condition', () => {
  const actions = new Map();
  registerActions({ register: (action) => actions.set(action.name, action) });
  const result = actions.get('calculate_dosage').execute({
    condition: 'Cedar Apple Rust',
    area_ha: 2.5,
    treatment_type: 'organic'
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.treatment_id, 'cedar_apple_rust');
  assert.strictEqual(result.dosage.rate_l_per_ha, 3);
  assert.strictEqual(result.dosage.total_liters, 7.5);
  assert.strictEqual(result.dosage.pre_harvest_interval_days, 7);
  assert.strictEqual(result.dosage.max_applications_per_season, 5);
});
