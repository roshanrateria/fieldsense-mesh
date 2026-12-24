import { describe, it } from 'node:test';
import assert from 'node:assert';
import { CONDITION_MAP, normalizeCondition, getSupportedLabels, isSupportedLabel } from './condition-normalization.mjs';

// The 38 PlantVillage id2label entries from config.json
const PLANT_VILLAGE_LABELS = [
  'Apple Scab',
  'Apple with Black Rot',
  'Cedar Apple Rust',
  'Healthy Apple',
  'Healthy Blueberry Plant',
  'Cherry with Powdery Mildew',
  'Healthy Cherry Plant',
  'Corn (Maize) with Cercospora and Gray Leaf Spot',
  'Corn (Maize) with Common Rust',
  'Corn (Maize) with Northern Leaf Blight',
  'Healthy Corn (Maize) Plant',
  'Grape with Black Rot',
  'Grape with Esca (Black Measles)',
  'Grape with Isariopsis Leaf Spot',
  'Healthy Grape Plant',
  'Orange with Citrus Greening',
  'Peach with Bacterial Spot',
  'Healthy Peach Plant',
  'Bell Pepper with Bacterial Spot',
  'Healthy Bell Pepper Plant',
  'Potato with Early Blight',
  'Potato with Late Blight',
  'Healthy Potato Plant',
  'Healthy Raspberry Plant',
  'Healthy Soybean Plant',
  'Squash with Powdery Mildew',
  'Strawberry with Leaf Scorch',
  'Healthy Strawberry Plant',
  'Tomato with Bacterial Spot',
  'Tomato with Early Blight',
  'Tomato with Late Blight',
  'Tomato with Leaf Mold',
  'Tomato with Septoria Leaf Spot',
  'Tomato with Spider Mites or Two-spotted Spider Mite',
  'Tomato with Target Spot',
  'Tomato Yellow Leaf Curl Virus',
  'Tomato Mosaic Virus',
  'Healthy Tomato Plant'
];

describe('CONDITION_MAP', () => {
  it('should have entries for all 38 PlantVillage id2label entries', () => {
    for (const label of PLANT_VILLAGE_LABELS) {
      assert.ok(CONDITION_MAP[label], `Missing entry for: ${label}`);
    }
  });

  it('should have crop, condition, and treatment_id for each entry', () => {
    for (const label of PLANT_VILLAGE_LABELS) {
      const entry = CONDITION_MAP[label];
      assert.ok(entry.crop, `${label} should have crop`);
      assert.ok(entry.condition, `${label} should have condition`);
      assert.ok(entry.treatment_id, `${label} should have treatment_id`);
    }
  });

  it('should have exactly 38 entries', () => {
    assert.strictEqual(Object.keys(CONDITION_MAP).length, 38);
  });
});

describe('normalizeCondition', () => {
  it('should normalize Apple Scab correctly', () => {
    const result = normalizeCondition('Apple Scab');
    assert.deepStrictEqual(result, { crop: 'apple', condition: 'scab', treatment_id: 'apple_scab' });
  });

  it('should normalize Healthy Tomato Plant correctly', () => {
    const result = normalizeCondition('Healthy Tomato Plant');
    assert.deepStrictEqual(result, { crop: 'tomato', condition: 'healthy', treatment_id: 'healthy_tomato' });
  });

  it('should normalize Tomato Yellow Leaf Curl Virus correctly', () => {
    const result = normalizeCondition('Tomato Yellow Leaf Curl Virus');
    assert.deepStrictEqual(result, { crop: 'tomato', condition: 'yellow_leaf_curl_virus', treatment_id: 'tomato_yellow_leaf_curl_virus' });
  });

  it('should normalize Tomato Mosaic Virus correctly', () => {
    const result = normalizeCondition('Tomato Mosaic Virus');
    assert.deepStrictEqual(result, { crop: 'tomato', condition: 'mosaic_virus', treatment_id: 'tomato_mosaic_virus' });
  });

  it('should normalize all 38 PlantVillage labels', () => {
    for (const label of PLANT_VILLAGE_LABELS) {
      const result = normalizeCondition(label);
      assert.ok(result, `${label} should normalize to a result`);
      assert.ok(result.crop, `${label} should have crop`);
      assert.ok(result.condition, `${label} should have condition`);
      assert.ok(result.treatment_id, `${label} should have treatment_id`);
    }
  });

  it('should return null for unknown labels', () => {
    assert.strictEqual(normalizeCondition('Unknown Disease'), null);
    assert.strictEqual(normalizeCondition('Random Text'), null);
  });
});

describe('getSupportedLabels', () => {
  it('should return all 38 PlantVillage labels', () => {
    const labels = getSupportedLabels();
    assert.strictEqual(labels.length, 38);
    for (const pvLabel of PLANT_VILLAGE_LABELS) {
      assert.ok(labels.includes(pvLabel), `Should include ${pvLabel}`);
    }
  });
});

describe('isSupportedLabel', () => {
  it('should return true for all PlantVillage labels', () => {
    for (const label of PLANT_VILLAGE_LABELS) {
      assert.strictEqual(isSupportedLabel(label), true, `${label} should be supported`);
    }
  });

  it('should return false for unknown labels', () => {
    assert.strictEqual(isSupportedLabel('Unknown Disease'), false);
    assert.strictEqual(isSupportedLabel('Random Text'), false);
  });
});
