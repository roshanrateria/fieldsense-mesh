import test from 'node:test';
import assert from 'node:assert';
import { 
  validateAnonymousSignal, 
  checkAdvisories, 
  generateSignalId, 
  getOutbreakState 
} from './app.js';

// Test getOutbreakState
test('getOutbreakState returns valid state', () => {
  const state = getOutbreakState();
  assert.ok(state.today);
  assert.strictEqual(state.version, 1);
  assert.ok(Array.isArray(state.supported_crops));
  assert.ok(Array.isArray(state.supported_conditions));
  assert.ok(Array.isArray(state.severity_bands));
  assert.strictEqual(state.grid_code_format, 'XX-00 (two uppercase letters, hyphen, two digits)');
});

// Test checkAdvisories
test('checkAdvisories returns alerts for valid grid/crop', () => {
  const result = checkAdvisories('MH-12', 'tomato');
  assert.ok(Array.isArray(result.alerts));
  assert.ok(Array.isArray(result.relief_programs));
  assert.strictEqual(result.grid_code, 'MH-12');
  assert.strictEqual(result.crop, 'tomato');
});

test('checkAdvisories returns error for invalid grid_code', () => {
  const result = checkAdvisories('invalid', 'tomato');
  assert.ok(result.error);
});

test('checkAdvisories returns error for invalid crop', () => {
  const result = checkAdvisories('MH-12', 'wheat');
  assert.ok(result.error);
});

// Test generateSignalId
test('generateSignalId creates valid signal ID', () => {
  const id = generateSignalId('MH-12', 'late_blight', Date.now());
  assert.ok(id.startsWith('SIG-MH-12-LATE_BLIGHT-'));
});

// Test validateAnonymousSignal
test('validateAnonymousSignal accepts valid payload', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'late_blight',
    severity_band: 'high'
  });
  assert.strictEqual(result.valid, true);
});

test('validateAnonymousSignal rejects unknown fields', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'rust',
    farmer_name: 'John Doe'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('Unknown field'));
});

test('validateAnonymousSignal rejects missing required field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('condition is required'));
});

// PII Rejection Tests
test('validateAnonymousSignal rejects phone number in condition field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: '+1-555-123-4567'
  });
  assert.strictEqual(result.valid, false);
  // Will fail on condition enum validation first, not PII detection
  assert.ok(result.reason.includes('condition'));
});

test('validateAnonymousSignal rejects email in crop field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'user@example.com',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
  // Will fail on crop enum validation first, not PII detection
  assert.ok(result.reason.includes('crop'));
});

test('validateAnonymousSignal rejects GPS decimal coordinates in grid_code', () => {
  const result = validateAnonymousSignal({
    grid_code: '19.0760, 72.8777',
    crop: 'tomato',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
  // Should fail on grid_code format first
});

test('validateAnonymousSignal rejects image data URI in condition field', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'data:image/png;base64,ABC123'
  });
  assert.strictEqual(result.valid, false);
  // Will fail on condition enum validation first, not PII detection
  assert.ok(result.reason.includes('condition'));
});

// Grid code format tests
test('validateAnonymousSignal rejects lowercase grid_code', () => {
  const result = validateAnonymousSignal({
    grid_code: 'mh-12',
    crop: 'tomato',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
});

test('validateAnonymousSignal rejects wrong format grid_code', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-123',  // Too many digits
    crop: 'tomato',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
});

// Crop enum validation tests
test('validateAnonymousSignal rejects unknown crop', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'wheat',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('crop must be one of'));
});

// Severity band validation tests
test('validateAnonymousSignal rejects invalid severity_band', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'rust',
    severity_band: 'extreme'
  });
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('severity_band'));
});

test('validateAnonymousSignal accepts valid severity_bands', () => {
  for (const band of ['low', 'medium', 'high', 'critical']) {
    const result = validateAnonymousSignal({
      grid_code: 'MH-12',
      crop: 'tomato',
      condition: 'rust',
      severity_band: band
    });
    assert.strictEqual(result.valid, true, `Expected ${band} to be valid`);
  }
});

test('validateAnonymousSignal accepts payload without severity_band', () => {
  const result = validateAnonymousSignal({
    grid_code: 'MH-12',
    crop: 'tomato',
    condition: 'rust'
  });
  assert.strictEqual(result.valid, true);
});
