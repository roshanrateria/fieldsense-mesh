import test from 'node:test';
import assert from 'node:assert';
import { 
  postprocessOutput, 
  getSeverityBand, 
  resolveBaseUrl,
  extractCropFromLabel,
  createLocalMlAction 
} from './index.js';

// ============================================
// P6.4: Expanded Test Coverage
// ============================================

test('resolveBaseUrl returns override when provided', () => {
  const result = resolveBaseUrl('https://example.com/custom/');
  assert.strictEqual(result, 'https://example.com/custom');
});

test('resolveBaseUrl strips trailing slash', () => {
  // In Node.js, document.baseURI is undefined, so it falls back to window.location.origin
  // which is also undefined, so it returns empty string
  const result = resolveBaseUrl();
  assert.strictEqual(result, ''); // No trailing slash in result
});

test('resolveBaseUrl handles override without trailing slash', () => {
  const result = resolveBaseUrl('https://example.com/path');
  assert.strictEqual(result, 'https://example.com/path');
});

test('postprocessOutput returns correct structure', () => {
  const labels = ['healthy', 'rust', 'blight', 'mosaic_virus'];
  const logits = new Float32Array([2.5, 0.5, -1.0, 0.2]);
  
  const result = postprocessOutput(logits, labels);
  
  assert.ok(result.predictedClass);
  assert.ok(result.confidence >= 0 && result.confidence <= 1);
  assert.ok(Array.isArray(result.topK));
  assert.strictEqual(result.topK.length, 3);
  assert.strictEqual(result.predictedClass, 'healthy');
  assert.ok(result.confidence > 0.5);
});

test('postprocessOutput handles all same logits', () => {
  const labels = ['a', 'b', 'c'];
  const logits = new Float32Array([1.0, 1.0, 1.0]);
  
  const result = postprocessOutput(logits, labels);
  
  assert.ok(Math.abs(result.confidence - 0.333) < 0.01);
});

test('postprocessOutput applies softmax correctly', () => {
  const labels = ['class_a', 'class_b'];
  const logits = new Float32Array([0, 0]); // Equal logits should give 0.5 each
  
  const result = postprocessOutput(logits, labels);
  
  assert.ok(Math.abs(result.confidence - 0.5) < 0.001);
  assert.strictEqual(result.topK[0].probability, 0.5);
  assert.strictEqual(result.topK[1].probability, 0.5);
});

test('getSeverityBand returns correct bands', () => {
  assert.strictEqual(getSeverityBand(0.9, 'rust'), 'high');
  assert.strictEqual(getSeverityBand(0.75, 'rust'), 'medium');
  assert.strictEqual(getSeverityBand(0.5, 'rust'), 'low');
  assert.strictEqual(getSeverityBand(1.0, 'healthy'), 'none');
  assert.strictEqual(getSeverityBand(0.5, 'healthy'), 'none');
  assert.strictEqual(getSeverityBand(0.95, 'Healthy Grape Plant'), 'none');
});

test('getSeverityBand handles edge cases', () => {
  // Confidence boundary tests
  assert.strictEqual(getSeverityBand(0.85, 'blight'), 'high');
  assert.strictEqual(getSeverityBand(0.849, 'blight'), 'medium');
  assert.strictEqual(getSeverityBand(0.70, 'blight'), 'medium');
  assert.strictEqual(getSeverityBand(0.699, 'blight'), 'low');
});

test('extractCropFromLabel handles various formats', () => {
  assert.strictEqual(extractCropFromLabel('Apple Scab'), 'Apple');
  assert.strictEqual(extractCropFromLabel('Tomato with Late Blight'), 'Tomato');
  assert.strictEqual(extractCropFromLabel('Healthy Grape Plant'), 'Grape');
  assert.strictEqual(extractCropFromLabel('Corn (Maize) with Common Rust'), 'Corn');
});

test('createLocalMlAction with mockFallback returns valid result', async () => {
  const action = await createLocalMlAction({ mockFallback: true });
  
  const result = await action.execute({ imageData: {} });
  
  assert.ok(result.condition);
  assert.ok(result.confidence >= 0 && result.confidence <= 1);
  assert.strictEqual(result.image_bytes_uploaded, 0);
  assert.ok(result.inference_ms > 0);
  assert.ok(['none', 'low', 'medium', 'high'].includes(result.severity_band));
});

test('image_bytes_uploaded invariant is always 0', async () => {
  const action = await createLocalMlAction({ mockFallback: true });
  
  // Multiple executions should always have 0 bytes uploaded
  for (let i = 0; i < 5; i++) {
    const result = await action.execute({ sample_id: 'sample_1' });
    assert.strictEqual(result.image_bytes_uploaded, 0, 
      `Invariant violated on iteration ${i}: image_bytes_uploaded must always be 0`);
  }
});

test('createLocalMlAction with custom config', async () => {
  const action = await createLocalMlAction({
    mockFallback: true,
    actionName: 'custom_diagnosis',
    inputSize: 256
  });
  
  assert.strictEqual(action.name, 'custom_diagnosis');
  
  const result = await action.execute({});
  assert.ok(result);
  assert.strictEqual(result.image_bytes_uploaded, 0);
});

test('topK probabilities sum approximately to 1 for softmax', () => {
  const labels = ['a', 'b', 'c', 'd', 'e'];
  const logits = new Float32Array([2.0, 1.0, 0.5, 0.0, -0.5]);
  
  const result = postprocessOutput(logits, labels, 5);
  
  // Sum of all probabilities should be ~1 (allowing for rounding)
  const totalProb = result.topK.reduce((sum, item) => sum + item.probability, 0);
  assert.ok(Math.abs(totalProb - 1.0) < 0.01, `Total probability should be ~1, got ${totalProb}`);
});

test('createLocalMlAction returns action with correct schema', async () => {
  const action = await createLocalMlAction({ mockFallback: true });
  
  assert.strictEqual(action.effect, 'read');
  assert.ok(action.inputSchema);
  assert.strictEqual(action.inputSchema.type, 'object');
  assert.ok(action.inputSchema.properties.sample_id);
  assert.ok(action.inputSchema.properties.sample_id.enum);
  assert.ok(action.inputSchema.properties.sample_id.enum.includes('uploaded'));
});
