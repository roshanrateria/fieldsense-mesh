// Test suite for advisory-engine.mjs - Whitelist-only PII guard
import test from 'node:test';
import assert from 'node:assert';
import {
  validateGridCode,
  validateCrop,
  validateCondition,
  validateSeverityBand,
  detectPII,
  validateAnonymousSignal,
  checkAdvisories,
  generateSignalId,
  getOutbreakState,
  CONSTANTS
} from './advisory-engine.mjs';

// ============================================
// Grid Code Validation Tests
// ============================================

test('validateGridCode accepts valid grid code format', () => {
  const result = validateGridCode('MH-12');
  assert.strictEqual(result.valid, true);
});

test('validateGridCode accepts valid grid code with different values', () => {
  assert.strictEqual(validateGridCode('KA-05').valid, true);
  assert.strictEqual(validateGridCode('PB-99').valid, true);
  assert.strictEqual(validateGridCode('AB-01').valid, true);
});

test('validateGridCode rejects lowercase letters', () => {
  const result = validateGridCode('mh-12');
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('XX-00'));
});

test('validateGridCode rejects missing hyphen', () => {
  const result = validateGridCode('MH12');
  assert.strictEqual(result.valid, false);
});

test('validateGridCode rejects wrong format (too many digits)', () => {
  const result = validateGridCode('MH-123');
  assert.strictEqual(result.valid, false);
});

test('validateGridCode rejects wrong format (single digit)', () => {
  const result = validateGridCode('MH-1');
  assert.strictEqual(result.valid, false);
});

test('validateGridCode rejects wrong format (single letter)', () => {
  const result = validateGridCode('M-12');
  assert.strictEqual(result.valid, false);
});

test('validateGridCode rejects non-string input', () => {
  assert.strictEqual(validateGridCode(123).valid, false);
  assert.strictEqual(validateGridCode(null).valid, false);
});

// ============================================
// Crop Validation Tests
// ============================================

test('validateCrop accepts valid crops', () => {
  assert.strictEqual(validateCrop('tomato').valid, true);
  assert.strictEqual(validateCrop('potato').valid, true);
  assert.strictEqual(validateCrop('grape').valid, true);
});

test('validateCrop is case-insensitive', () => {
  assert.strictEqual(validateCrop('TOMATO').valid, true);
  assert.strictEqual(validateCrop('Tomato').valid, true);
});

test('validateCrop rejects unknown crop', () => {
  const result = validateCrop('wheat');
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('crop must be one of'));
});

test('validateCrop rejects non-string input', () => {
  assert.strictEqual(validateCrop(123).valid, false);
});

// ============================================
// Condition Validation Tests
// ============================================

test('validateCondition accepts valid conditions', () => {
  assert.strictEqual(validateCondition('rust').valid, true);
  assert.strictEqual(validateCondition('blight').valid, true);
  assert.strictEqual(validateCondition('mosaic_virus').valid, true);
});

test('validateCondition is case-insensitive', () => {
  assert.strictEqual(validateCondition('RUST').valid, true);
  assert.strictEqual(validateCondition('Powdery_Mildew').valid, true);
});

test('validateCondition rejects unknown condition', () => {
  const result = validateCondition('unknown_disease');
  assert.strictEqual(result.valid, false);
});

// ============================================
// Severity Band Validation Tests
// ============================================

test('validateSeverityBand accepts valid bands', () => {
  assert.strictEqual(validateSeverityBand('low').valid, true);
  assert.strictEqual(validateSeverityBand('medium').valid, true);
  assert.strictEqual(validateSeverityBand('high').valid, true);
  assert.strictEqual(validateSeverityBand('critical').valid, true);
});

test('validateSeverityBand is case-insensitive', () => {
  assert.strictEqual(validateSeverityBand('LOW').valid, true);
  assert.strictEqual(validateSeverityBand('High').valid, true);
});

test('validateSeverityBand rejects unknown band', () => {
  const result = validateSeverityBand('extreme');
  assert.strictEqual(result.valid, false);
});

// ============================================
// PII Detection Tests
// ============================================

test('detectPII detects phone number patterns', () => {
  assert.strictEqual(detectPII('+1-555-123-4567').hasPII, true);
  assert.strictEqual(detectPII('555-123-4567').hasPII, true);
  assert.strictEqual(detectPII('5551234567').hasPII, true);
  assert.strictEqual(detectPII('+919876543210').hasPII, true);
});

test('detectPII detects email patterns', () => {
  assert.strictEqual(detectPII('user@example.com').hasPII, true);
  assert.strictEqual(detectPII('test@test.org').hasPII, true);
});

test('detectPII detects GPS decimal coordinates', () => {
  assert.strictEqual(detectPII('19.0760, 72.8777').hasPII, true);
  assert.strictEqual(detectPII('-33.8688, 151.2093').hasPII, true);
  assert.strictEqual(detectPII('40.7128,-74.0060').hasPII, true);
});

test('detectPII detects GPS DMS coordinates', () => {
  assert.strictEqual(detectPII('19° 4\' 33.6" N').hasPII, true);
  assert.strictEqual(detectPII('72° 52\' 39.7" E').hasPII, true);
  assert.strictEqual(detectPII('40°30\'0" N').hasPII, true);
});

test('detectPII detects image data URIs', () => {
  assert.strictEqual(detectPII('data:image/png;base64,ABC123').hasPII, true);
  assert.strictEqual(detectPII('data:image/jpeg;base64,XYZ789').hasPII, true);
});

test('detectPII accepts valid strings without PII', () => {
  assert.strictEqual(detectPII('tomato').hasPII, false);
  assert.strictEqual(detectPII('MH-12').hasPII, false);
  assert.strictEqual(detectPII('rust').hasPII, false);
});

// ============================================
// Anonymous Signal Validation Tests
// ============================================

test('validateAnonymousSignal accepts valid payload', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'late_blight',
    severity_band: 'high'
  });
  assert.strictEqual(result.valid, true);
});

test('validateAnonymousSignal accepts payload without optional severity_band', () => {
  const result = validateAnonymousSignal({
    grid_code: 'KA-05',
    crop: 'potato',
    condition: 'blight'
  });
  assert.strictEqual(result.valid, true);
});

test('validateAnonymousSignal rejects unknown fields (whitelist enforcement)', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'rust',
    farmer_name: 'John Doe'  // Unknown field
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('Unknown field'));
});

test('validateAnonymousSignal rejects missing required field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato'
    // missing condition
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('condition is required'));
});

test('validateAnonymousSignal rejects invalid grid_code', () => {
  const result = validateAnonymousSignal({
    grid_code: 'invalid',
    crop: 'tomato',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
});

test('validateAnonymousSignal rejects invalid crop', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'wheat',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
});

test('validateAnonymousSignal rejects invalid condition', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'unknown_disease'
  });
  assert.strictEqual(result.valid, false);
});

test('validateAnonymousSignal rejects invalid severity_band', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'rust',
    severity_band: 'extreme'
  });
  assert.strictEqual(result.valid, false);
});

test('validateAnonymousSignal rejects phone number in any field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: '+1-555-123-4567'  // Phone number in wrong field
  });
  assert.strictEqual(result.valid, false);
  // Will fail on condition enum validation first, not PII detection
  assert.ok(result.reason.includes('condition'));
});

test('validateAnonymousSignal rejects email in any field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'user@example.com',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
  // Will fail on crop enum validation first, not PII detection
  assert.ok(result.reason.includes('crop'));
});

test('validateAnonymousSignal rejects GPS coordinates in grid_code', () => {
  const result = validateAnonymousSignal({
    grid_code: '19.0760, 72.8777',
    crop: 'tomato',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
  // Should fail on both grid_code format AND GPS detection
});

test('validateAnonymousSignal rejects image data URI', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'data:image/png;base64,ABC123'
  });
  assert.strictEqual(result.valid, false);
  // Will fail on condition enum validation first, not PII detection
  assert.ok(result.reason.includes('condition'));
});

// Test that PII detection works for fields that pass enum validation
// (e.g., if we had a free-text field that passes validation but contains PII)
test('PII detection catches phone patterns in hypothetical free-text fields', () => {
  // This tests the detectPII function directly
  assert.strictEqual(detectPII('+1-555-123-4567').hasPII, true);
  assert.strictEqual(detectPII('user@example.com').hasPII, true);
  assert.strictEqual(detectPII('19.0760, 72.8777').hasPII, true);
  assert.strictEqual(detectPII('data:image/png;base64,ABC').hasPII, true);
});

test('validateAnonymousSignal rejects non-object payload', () => {
  assert.strictEqual(validateAnonymousSignal(null).valid, false);
  assert.strictEqual(validateAnonymousSignal('string').valid, false);
  assert.strictEqual(validateAnonymousSignal(123).valid, false);
});

// ============================================
// Check Advisories Tests
// ============================================

test('checkAdvisories returns alerts for known grid/crop combination', () => {
  const result = checkAdvisories('MH-12', 'tomato');
  assert.ok(Array.isArray(result.alerts));
  assert.ok(Array.isArray(result.relief_programs));
});

test('checkAdvisories returns empty arrays for valid but unknown combination', () => {
  const result = checkAdvisories('XX-99', 'tomato');
  assert.ok(Array.isArray(result.alerts));
  assert.ok(Array.isArray(result.relief_programs));
});

test('checkAdvisories returns error for invalid grid_code', () => {
  const result = checkAdvisories('invalid', 'tomato');
  assert.ok(result.error);
});

test('checkAdvisories returns error for invalid crop', () => {
  const result = checkAdvisories('MH-12', 'wheat');
  assert.ok(result.error);
});

// ============================================
// Generate Signal ID Tests
// ============================================

test('generateSignalId creates valid format', () => {
  const id = generateSignalId('MH-12', 'late_blight', Date.now());
  assert.ok(id.startsWith('SIG-MH-12-LATE_BLIGHT-'));
});

test('generateSignalId is unique for different timestamps', () => {
  const id1 = generateSignalId('MH-12', 'rust', 1000);
  const id2 = generateSignalId('MH-12', 'rust', 2000);
  // Date portion will differ
  assert.notStrictEqual(id1, id2);
});

// ============================================
// Get Outbreak State Tests
// ============================================

test('getOutbreakState returns valid state object', () => {
  const state = getOutbreakState();
  assert.ok(state.today);
  assert.strictEqual(state.version, 1);
  assert.ok(Array.isArray(state.supported_crops));
  assert.ok(Array.isArray(state.supported_conditions));
  assert.ok(Array.isArray(state.severity_bands));
  assert.ok(state.grid_code_format);
});

test('getOutbreakState includes expected crops', () => {
  const state = getOutbreakState();
  assert.ok(state.supported_crops.includes('tomato'));
  assert.ok(state.supported_crops.includes('potato'));
  assert.ok(state.supported_crops.includes('grape'));
});

test('getOutbreakState includes expected conditions', () => {
  const state = getOutbreakState();
  assert.ok(state.supported_conditions.includes('healthy'));
  assert.ok(state.supported_conditions.includes('rust'));
  assert.ok(state.supported_conditions.includes('blight'));
});
