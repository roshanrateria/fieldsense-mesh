// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module".

// Mock page state for the hub
const hubState = {
  today: new Date().toISOString().split('T')[0],
  version: 1,
  partner_links: {
    agronomy_peer: "http://127.0.0.1:4102"
  }
};

/**
 * Determine severity band based on confidence and condition
 */
function getSeverityBand(confidence, condition) {
  if (condition.toLowerCase().includes('healthy')) return 'none';
  if (confidence >= 0.85) return 'high';
  if (confidence >= 0.70) return 'medium';
  return 'low';
}

/**
 * Extract crop name from PlantVillage label
 * e.g., "Apple Scab" -> "Apple", "Tomato with Late Blight" -> "Tomato"
 */
function extractCropFromLabel(label) {
  // Handle "Healthy X" pattern
  if (label.startsWith('Healthy ')) {
    return label.replace('Healthy ', '').replace(' Plant', '');
  }
  // Handle "X with Y" pattern
  const withMatch = label.match(/^(.+?)\s+with\s+/);
  if (withMatch) {
    return withMatch[1];
  }
  // Handle simple "Crop Condition" pattern (e.g., "Apple Scab")
  const parts = label.split(' ');
  if (parts.length >= 2 && !['with', 'and', 'or'].includes(parts[1].toLowerCase())) {
    return parts[0];
  }
  return parts[0] || 'Unknown';
}

// Runtime state for current image (held in browser memory, never uploaded)
let currentImageData = null;

/**
 * Set the current image data (called by UI when user uploads/selects an image)
 */
export function setCurrentImage(imageData) {
  currentImageData = imageData;
}

/**
 * Get the current image data
 */
export function getCurrentImage() {
  return currentImageData;
}

// ONNX session cache (loaded lazily on first inference)
let onnxSession = null;
let onnxConfig = null;
let onnxPreprocessor = null;
let onnxLoading = false;
let onnxError = null;

/**
 * Lazy-load ONNX resources on first inference
 */
async function ensureOnnxLoaded() {
  if (onnxSession && onnxConfig && onnxPreprocessor) {
    return { session: onnxSession, config: onnxConfig, preprocessor: onnxPreprocessor };
  }
  
  if (onnxError) {
    throw onnxError;
  }
  
  if (onnxLoading) {
    // Wait for existing load
    let attempts = 0;
    while (onnxLoading && attempts < 100) {
      await new Promise(r => setTimeout(r, 100));
      attempts++;
    }
    if (onnxError) throw onnxError;
    if (onnxSession && onnxConfig && onnxPreprocessor) {
      return { session: onnxSession, config: onnxConfig, preprocessor: onnxPreprocessor };
    }
    throw new Error('Model loading failed');
  }
  
  onnxLoading = true;
  
  try {
    // Dynamic import of self-hosted ONNX runtime
    const ort = await import('./vendor/ort/ort.wasm.min.mjs');
    
    // Configure for single-threaded WASM (no COOP/COEP required)
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = './vendor/ort/';
    
    // Load config files in parallel
    const [configResp, preprocessorResp] = await Promise.all([
      fetch('./models/config.json'),
      fetch('./models/preprocessor_config.json')
    ]);
    
    if (!configResp.ok) throw new Error(`Failed to load config.json: ${configResp.status}`);
    if (!preprocessorResp.ok) throw new Error(`Failed to load preprocessor_config.json: ${preprocessorResp.status}`);
    
    onnxConfig = await configResp.json();
    onnxPreprocessor = await preprocessorResp.json();
    
    // Create ONNX session
    onnxSession = await ort.InferenceSession.create('./models/leaf_model.onnx', {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    });
    
    return { session: onnxSession, config: onnxConfig, preprocessor: onnxPreprocessor };
  } catch (err) {
    onnxError = err;
    throw err;
  } finally {
    onnxLoading = false;
  }
}

/**
 * Preprocess image for MobileNetV2 ONNX model
 */
function preprocessImage(input, targetSize, mean, std) {
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  
  if (input instanceof HTMLCanvasElement || input instanceof ImageBitmap) {
    ctx.drawImage(input, 0, 0, targetSize, targetSize);
  } else if (input instanceof ImageData) {
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = input.width;
    tempCanvas.height = input.height;
    tempCanvas.getContext('2d').putImageData(input, 0, 0);
    ctx.drawImage(tempCanvas, 0, 0, targetSize, targetSize);
  } else {
    throw new Error('Unsupported input type');
  }
  
  const imageData = ctx.getImageData(0, 0, targetSize, targetSize);
  const { data } = imageData;
  const tensor = new Float32Array(3 * targetSize * targetSize);
  const numPixels = targetSize * targetSize;
  
  for (let i = 0; i < numPixels; i++) {
    const r = data[i * 4] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    
    tensor[i] = (r - mean[0]) / std[0];
    tensor[numPixels + i] = (g - mean[1]) / std[1];
    tensor[2 * numPixels + i] = (b - mean[2]) / std[2];
  }
  
  return tensor;
}

/**
 * Apply softmax and get top-k predictions
 */
function postprocessOnnxOutput(output, id2label, topK = 3) {
  const numClasses = output.length;
  const maxLogit = Math.max(...output);
  const expValues = new Float32Array(numClasses);
  let sumExp = 0;
  
  for (let i = 0; i < numClasses; i++) {
    expValues[i] = Math.exp(output[i] - maxLogit);
    sumExp += expValues[i];
  }
  
  const probabilities = new Float32Array(numClasses);
  for (let i = 0; i < numClasses; i++) {
    probabilities[i] = expValues[i] / sumExp;
  }
  
  const indexed = [];
  for (let i = 0; i < numClasses; i++) {
    indexed.push({
      index: i,
      label: id2label[i.toString()] || `class_${i}`,
      probability: probabilities[i]
    });
  }
  
  indexed.sort((a, b) => b.probability - a.probability);
  
  return {
    predictedClass: indexed[0].label,
    confidence: indexed[0].probability,
    topK: indexed.slice(0, topK).map(item => ({
      condition: item.label,
      probability: Math.round(item.probability * 1000) / 1000
    }))
  };
}

class SiteActions {
  static registerActions(actions) {
    // Register actions synchronously (ONNX loaded lazily on first inference)
    actions.register(SiteActions.getHubStateAction());
    actions.register(SiteActions.diagnoseLeafAction());
  }

  static getHubStateAction() {
    return {
      name: 'get_hub_state',
      description: 'Returns the current hub state including today\'s date and partner links. Call it before answering questions about the site or its partners.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      execute: () => ({ ...hubState })
    };
  }

  static diagnoseLeafAction() {
    // Return action synchronously - ONNX session loaded lazily on first execute()
    return {
      name: 'diagnose_leaf',
      description: 'Analyzes a crop leaf image locally in the browser using ONNX to detect plant diseases. Returns diagnosis with condition, confidence, severity band, and top predictions. Zero image bytes are uploaded - all inference happens locally.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: [],
        properties: {
          sample_id: {
            type: 'string',
            description: "Reference to image sample: 'uploaded' for user-uploaded image, or 'sample_1' through 'sample_4' for built-in test samples (Tomato, Apple, Corn, Grape)"
          }
        }
      },
      async execute(args) {
        const startTime = performance.now();
        
        try {
          // Get image from page state
          const imageData = currentImageData;
          
          if (!imageData) {
            return {
              ok: false,
              reason: 'No image available. Please upload or select a leaf image first.',
              image_bytes_uploaded: 0
            };
          }
          
          // Load ONNX resources lazily
          const { session, config, preprocessor } = await ensureOnnxLoaded();
          
          const mean = preprocessor.image_mean || [0.5, 0.5, 0.5];
          const std = preprocessor.image_std || [0.5, 0.5, 0.5];
          const imageSize = config.image_size || 224;
          
          // Preprocess image
          const tensorData = preprocessImage(imageData, imageSize, mean, std);
          
          // Import ort for Tensor creation
          const ort = await import('./vendor/ort/ort.wasm.min.mjs');
          const tensor = new ort.Tensor('float32', tensorData, [1, 3, imageSize, imageSize]);
          
          // Run inference
          const inputName = session.inputNames[0];
          const results = await session.run({ [inputName]: tensor });
          const outputName = session.outputNames[0];
          const output = results[outputName].data;
          
          // Post-process
          const { predictedClass, confidence, topK } = postprocessOnnxOutput(output, config.id2label, 3);
          const crop = extractCropFromLabel(predictedClass);
          const inferenceMs = Math.round(performance.now() - startTime);
          
          return {
            crop,
            condition: predictedClass,
            confidence: Math.round(confidence * 1000) / 1000,
            severity_band: getSeverityBand(confidence, predictedClass),
            top_k: topK,
            inference_ms: inferenceMs,
            model_source: 'onnx-wasm-local',
            image_bytes_uploaded: 0
          };
        } catch (error) {
          const inferenceMs = Math.round(performance.now() - startTime);
          return {
            ok: false,
            reason: `Diagnosis failed: ${error.message}`,
            inference_ms: inferenceMs,
            image_bytes_uploaded: 0
          };
        }
      }
    };
  }
}

export const registerActions = SiteActions.registerActions;
