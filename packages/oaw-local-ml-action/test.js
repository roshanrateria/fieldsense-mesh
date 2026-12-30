/**
 * Unit tests for oaw-local-ml-action
 * Run with: node --test packages/oaw-local-ml-action/test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBaseUrl, joinUrl, extractCropFromLabel } from './index.js';

describe('extractCropFromLabel', () => {
  it('maps Cedar Apple Rust to Apple, never Cedar', () => {
    assert.strictEqual(extractCropFromLabel('Cedar Apple Rust'), 'Apple');
  });

  it('maps PlantVillage folder labels like Apple___Cedar_apple_rust to Apple', () => {
    assert.strictEqual(extractCropFromLabel('Apple___Cedar_apple_rust'), 'Apple');
  });

  it('preserves crop names for other PlantVillage label formats', () => {
    assert.strictEqual(extractCropFromLabel('Apple Scab'), 'Apple');
    assert.strictEqual(extractCropFromLabel('Tomato with Late Blight'), 'Tomato');
    assert.strictEqual(extractCropFromLabel('Healthy Grape Plant'), 'Grape');
    assert.strictEqual(extractCropFromLabel('Corn (Maize) with Common Rust'), 'Corn');
    assert.strictEqual(extractCropFromLabel('Bell Pepper with Bacterial Spot'), 'Bell Pepper');
  });
});

describe('resolveBaseUrl', () => {
  it('returns URL with trailing slash', () => {
    const result = resolveBaseUrl('http://localhost:4101');
    assert.strictEqual(result, 'http://localhost:4101/');
  });

  it('preserves existing trailing slash', () => {
    const result = resolveBaseUrl('http://localhost:4101/');
    assert.strictEqual(result, 'http://localhost:4101/');
  });

  it('handles subpath URLs', () => {
    const result = resolveBaseUrl('https://example.github.io/repo');
    assert.strictEqual(result, 'https://example.github.io/repo/');
  });

  it('handles subpath URLs with trailing slash', () => {
    const result = resolveBaseUrl('https://example.github.io/repo/');
    assert.strictEqual(result, 'https://example.github.io/repo/');
  });
});

describe('joinUrl', () => {
  it('joins base URL with relative path', () => {
    const result = joinUrl('http://localhost:4101/', 'models/config.json');
    assert.strictEqual(result, 'http://localhost:4101/models/config.json');
  });

  it('handles ./ prefix in relative path', () => {
    const result = joinUrl('http://localhost:4101/', './models/config.json');
    assert.strictEqual(result, 'http://localhost:4101/models/config.json');
  });

  it('handles base URL without trailing slash', () => {
    const result = joinUrl('http://localhost:4101', 'models/config.json');
    assert.strictEqual(result, 'http://localhost:4101/models/config.json');
  });

  it('handles both ./ prefix and missing trailing slash', () => {
    const result = joinUrl('http://localhost:4101', './models/config.json');
    assert.strictEqual(result, 'http://localhost:4101/models/config.json');
  });

  it('handles subpath base URLs', () => {
    const result = joinUrl('https://example.github.io/repo/', './models/config.json');
    assert.strictEqual(result, 'https://example.github.io/repo/models/config.json');
  });

  it('handles subpath base URLs without trailing slash', () => {
    const result = joinUrl('https://example.github.io/repo', './models/config.json');
    assert.strictEqual(result, 'https://example.github.io/repo/models/config.json');
  });

  it('never produces malformed URLs like base./path', () => {
    // This was the original bug: http://localhost:4101./models/config.json
    const result = joinUrl('http://localhost:4101', './models/config.json');
    assert.ok(!result.includes('4101.'), `URL should not contain malformed segment: ${result}`);
    assert.ok(result.includes('4101/'), `URL should have proper separator: ${result}`);
  });

  it('handles vendor paths', () => {
    const result = joinUrl('http://localhost:4101/', './vendor/ort/ort.wasm.min.mjs');
    assert.strictEqual(result, 'http://localhost:4101/vendor/ort/ort.wasm.min.mjs');
  });

  it('handles nested paths', () => {
    const result = joinUrl('https://site.pages.dev/path/', './deeply/nested/file.json');
    assert.strictEqual(result, 'https://site.pages.dev/path/deeply/nested/file.json');
  });
});

describe('URL resolution integration', () => {
  it('simulates real ONNX model loading URLs', () => {
    const base = resolveBaseUrl('http://localhost:4101');
    
    const configUrl = joinUrl(base, './models/config.json');
    const preprocessorUrl = joinUrl(base, './models/preprocessor_config.json');
    const modelUrl = joinUrl(base, './models/leaf_model.onnx');
    const wasmUrl = joinUrl(base, './vendor/ort/ort.wasm.min.mjs');
    
    assert.strictEqual(configUrl, 'http://localhost:4101/models/config.json');
    assert.strictEqual(preprocessorUrl, 'http://localhost:4101/models/preprocessor_config.json');
    assert.strictEqual(modelUrl, 'http://localhost:4101/models/leaf_model.onnx');
    assert.strictEqual(wasmUrl, 'http://localhost:4101/vendor/ort/ort.wasm.min.mjs');
  });

  it('simulates GitHub Pages subpath deployment', () => {
    const base = resolveBaseUrl('https://user.github.io/fieldsense-mesh');
    
    const configUrl = joinUrl(base, './models/config.json');
    const wasmUrl = joinUrl(base, './vendor/ort/ort.wasm.min.mjs');
    
    assert.strictEqual(configUrl, 'https://user.github.io/fieldsense-mesh/models/config.json');
    assert.strictEqual(wasmUrl, 'https://user.github.io/fieldsense-mesh/vendor/ort/ort.wasm.min.mjs');
  });
});
