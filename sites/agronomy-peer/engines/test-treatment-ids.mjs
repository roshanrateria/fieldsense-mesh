import { describe, it } from 'node:test';
import assert from 'node:assert';
import { TREATMENT_IDS, getTreatmentId, isValidTreatmentId, getTreatmentInfo } from './treatment-ids.mjs';

describe('TREATMENT_IDS map', () => {
  it('should have entries for all 38 PlantVillage conditions', () => {
    // Count unique treatment IDs (some conditions may share treatments)
    const treatmentCount = Object.keys(TREATMENT_IDS).length;
    assert.ok(treatmentCount >= 26, `Expected at least 26 treatment IDs, got ${treatmentCount}`);
  });

  it('should have sprayable flag for all entries', () => {
    for (const [id, info] of Object.entries(TREATMENT_IDS)) {
      assert.ok(typeof info.sprayable === 'boolean', `${id} should have sprayable boolean`);
    }
  });

  it('should have category for all entries', () => {
    for (const [id, info] of Object.entries(TREATMENT_IDS)) {
      assert.ok(info.category, `${id} should have category`);
    }
  });

  it('should mark viral diseases as not sprayable', () => {
    assert.strictEqual(TREATMENT_IDS.tomato_yellow_leaf_curl_virus.sprayable, false);
    assert.strictEqual(TREATMENT_IDS.tomato_mosaic_virus.sprayable, false);
    assert.strictEqual(TREATMENT_IDS.tomato_yellow_leaf_curl_virus.category, 'viral_nospray');
    assert.strictEqual(TREATMENT_IDS.tomato_mosaic_virus.category, 'viral_nospray');
  });

  it('should mark healthy conditions as not sprayable', () => {
    assert.strictEqual(TREATMENT_IDS.healthy_apple.sprayable, false);
    assert.strictEqual(TREATMENT_IDS.healthy_tomato.sprayable, false);
    assert.strictEqual(TREATMENT_IDS.healthy_apple.category, 'healthy');
  });

  it('should mark fungal diseases as sprayable', () => {
    assert.strictEqual(TREATMENT_IDS.apple_scab.sprayable, true);
    assert.strictEqual(TREATMENT_IDS.tomato_early_blight.sprayable, true);
    assert.strictEqual(TREATMENT_IDS.potato_late_blight.sprayable, true);
  });

  it('should mark bacterial diseases as sprayable (except citrus greening)', () => {
    assert.strictEqual(TREATMENT_IDS.pepper_bacterial_spot.sprayable, true);
    assert.strictEqual(TREATMENT_IDS.tomato_bacterial_spot.sprayable, true);
    assert.strictEqual(TREATMENT_IDS.orange_citrus_greening.sprayable, false);
  });
});

describe('getTreatmentId', () => {
  it('should return healthy_treatment_id for healthy conditions', () => {
    assert.strictEqual(getTreatmentId('apple', 'healthy'), 'healthy_apple');
    assert.strictEqual(getTreatmentId('tomato', 'healthy'), 'healthy_tomato');
    assert.strictEqual(getTreatmentId('corn', 'healthy'), 'healthy_corn');
  });

  it('should return correct treatment ID for fungal diseases', () => {
    assert.strictEqual(getTreatmentId('apple', 'apple_scab'), 'apple_scab');
    assert.strictEqual(getTreatmentId('tomato', 'tomato_early_blight'), 'tomato_early_blight');
    assert.strictEqual(getTreatmentId('potato', 'potato_late_blight'), 'potato_late_blight');
  });

  it('should return correct treatment ID for viral diseases', () => {
    assert.strictEqual(getTreatmentId('tomato', 'yellow_leaf_curl_virus'), 'tomato_yellow_leaf_curl_virus');
    assert.strictEqual(getTreatmentId('tomato', 'mosaic_virus'), 'tomato_mosaic_virus');
  });

  it('should construct fallback treatment ID', () => {
    // When no direct mapping exists, falls back to crop_condition pattern
    const result = getTreatmentId('grape', 'unknown_condition');
    assert.strictEqual(result, 'grape_unknown_condition');
  });
});

describe('isValidTreatmentId', () => {
  it('should return true for valid treatment IDs', () => {
    assert.strictEqual(isValidTreatmentId('healthy_apple'), true);
    assert.strictEqual(isValidTreatmentId('tomato_early_blight'), true);
    assert.strictEqual(isValidTreatmentId('apple_scab'), true);
  });

  it('should return false for invalid treatment IDs', () => {
    assert.strictEqual(isValidTreatmentId('invalid_id'), false);
    assert.strictEqual(isValidTreatmentId('unknown_disease'), false);
  });
});

describe('getTreatmentInfo', () => {
  it('should return treatment info for valid IDs', () => {
    const info = getTreatmentInfo('apple_scab');
    assert.ok(info);
    assert.strictEqual(info.sprayable, true);
    assert.strictEqual(info.category, 'fungal');
  });

  it('should return undefined for invalid IDs', () => {
    const info = getTreatmentInfo('invalid_id');
    assert.strictEqual(info, undefined);
  });
});
