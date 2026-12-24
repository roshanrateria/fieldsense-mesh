// Cross-peer contract test: verifies every sprayable treatment_id in TREATMENT_IDS
// has a corresponding inventory entry in coop-peer, and viral/healthy IDs return
// zero-purchase guidance.

import test from 'node:test';
import assert from 'node:assert';
import { TREATMENT_IDS } from './engines/treatment-ids.mjs';
import { checkStock, getStockedTreatmentIds } from './engines/inventory-engine.mjs';

test('All sprayable treatment IDs have co-op inventory entries', () => {
  const stockedIds = getStockedTreatmentIds();
  const sprayableIds = Object.entries(TREATMENT_IDS)
    .filter(([id, info]) => info.sprayable === true)
    .map(([id]) => id);
  
  const missing = sprayableIds.filter(id => !stockedIds.includes(id));
  
  assert.strictEqual(
    missing.length, 
    0, 
    `Missing inventory for sprayable treatments: ${missing.join(', ')}`
  );
});

test('Healthy treatment IDs return zero-purchase guidance', () => {
  const healthyIds = Object.entries(TREATMENT_IDS)
    .filter(([id, info]) => info.category === 'healthy')
    .map(([id]) => id);
  
  assert.ok(healthyIds.length > 0, 'Should have healthy treatment IDs');
  
  for (const id of healthyIds) {
    const result = checkStock(id, 1);
    assert.strictEqual(result.ok, true, `${id} should return ok: true`);
    assert.strictEqual(result.sprayable, false, `${id} should be non-sprayable`);
    assert.strictEqual(result.available, false, `${id} should not be available for purchase`);
    assert.ok(result.advisory, `${id} should have advisory message`);
    assert.ok(
      result.advisory.includes('No treatment'), 
      `${id} advisory should mention no treatment needed`
    );
  }
});

test('Viral treatment IDs return no-spray guidance', () => {
  const viralIds = Object.entries(TREATMENT_IDS)
    .filter(([id, info]) => info.category === 'viral_nospray')
    .map(([id]) => id);
  
  assert.ok(viralIds.length > 0, 'Should have viral treatment IDs');
  
  for (const id of viralIds) {
    const result = checkStock(id, 1);
    assert.strictEqual(result.ok, true, `${id} should return ok: true`);
    assert.strictEqual(result.sprayable, false, `${id} should be non-sprayable`);
    assert.strictEqual(result.available, false, `${id} should not be available for purchase`);
    assert.ok(result.advisory, `${id} should have advisory message`);
    assert.ok(
      result.advisory.toLowerCase().includes('no chemical treatment') || 
      result.advisory.toLowerCase().includes('remove infected'),
      `${id} advisory should mention no chemical treatment`
    );
  }
});

test('Citrus greening returns no-spray guidance', () => {
  const result = checkStock('orange_citrus_greening', 1);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.sprayable, false);
  assert.ok(result.advisory);
});

test('Stocked treatments have valid price in paise (integer)', () => {
  const stockedIds = getStockedTreatmentIds();
  
  for (const id of stockedIds) {
    const result = checkStock(id, 1);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(typeof result.pricePerPack, 'number');
    assert.strictEqual(result.pricePerPack, Math.floor(result.pricePerPack), 
      `${id} price should be integer paise`);
    assert.strictEqual(result.currency, 'INR');
  }
});

test('Inventory count matches TREATMENT_IDS sprayable count', () => {
  const stockedIds = getStockedTreatmentIds();
  const sprayableIds = Object.entries(TREATMENT_IDS)
    .filter(([id, info]) => info.sprayable === true)
    .map(([id]) => id);
  
  assert.strictEqual(
    stockedIds.length, 
    sprayableIds.length, 
    `Inventory count (${stockedIds.length}) should match sprayable treatments (${sprayableIds.length})`
  );
});
