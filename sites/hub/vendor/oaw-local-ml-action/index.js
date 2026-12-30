/**
 * OAW Local ML Action - ONNX Runtime Web to OAW Action Bridge
 * 
 * Provides real in-browser ONNX inference for crop leaf disease diagnosis.
 * - Self-hosted ONNX runtime (no CDN)
 * - Single-threaded WASM (no COOP/COEP headers required)
 * - Zero image uploads (all inference local)
 */

// Cache for loaded resources
let cachedSession = null;
let cachedConfig = null;
let cachedPreprocessor = null;
let isLoading = false;
let loadError = null;

// Configuration with defaults (can be overridden via createLocalMlAction)
let config = {
  modelPath: './models/leaf_model.onnx',
  configPath: './models/config.json',
  preprocessorPath: './models/preprocessor_config.json',
  modelBaseUrl: null,  // Resolved dynamically
  wasmBaseUrl: null,   // Resolved dynamically
  inputSize: 224
};

/**
 * Resolve a URL relative to document.baseURI
 * Enables deployment on root domains or GitHub Pages subpaths
 * @param {string} override - Optional explicit override URL
 * @returns {string} Base URL with trailing slash for proper URL resolution
 */
export function resolveBaseUrl(override) {
  const base = override 
    ? override 
    : ((typeof document !== 'undefined' && document.baseURI) 
      ? document.baseURI 
      : (typeof window !== 'undefined' ? window.location.href : ''));
  // Ensure trailing slash for proper URL resolution
  return base.endsWith('/') ? base : base + '/';
}

/**
 * Join a base URL with a relative path, handling ./ prefixes correctly
 * Uses URL constructor for proper resolution
 * @param {string} baseUrl - Base URL (with or without trailing slash)
 * @param {string} relativePath - Relative path (with or without ./ prefix)
 * @returns {string} Properly resolved URL
 */
export function joinUrl(baseUrl, relativePath) {
  // Ensure base has trailing slash for URL constructor
  const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  // Strip leading ./ if present since URL constructor handles it
  const path = relativePath.startsWith('./') ? relativePath.slice(2) : relativePath;
  return new URL(path, base).href;
}

/**
 * Apply softmax to logits and get top-k predictions
 */
export function postprocessOutput(output, id2label, topK = 3) {
  const numClasses = output.length;
  
  // Softmax: exp(x - max) / sum(exp)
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
  
  // Build indexed predictions
  const indexed = [];
  for (let i = 0; i < numClasses; i++) {
    indexed.push({
      index: i,
      label: id2label[i.toString()] || `class_${i}`,
      probability: probabilities[i]
    });
  }
  
  // Sort by probability descending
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

/**
 * Determine severity band based on confidence and condition
 */
export function getSeverityBand(confidence, condition) {
  if (condition.toLowerCase().includes('healthy')) return 'none';
  if (confidence >= 0.85) return 'high';
  if (confidence >= 0.70) return 'medium';
  return 'low';
}

const PLANTVILLAGE_CROPS = [
  'Bell Pepper',
  'Blueberry',
  'Raspberry',
  'Strawberry',
  'Soybean',
  'Potato',
  'Tomato',
  'Squash',
  'Cherry',
  'Orange',
  'Peach',
  'Apple',
  'Grape',
  'Corn'
];

/**
 * Extract crop name from PlantVillage label
 * e.g., "Apple Scab" -> "Apple", "Tomato with Late Blight" -> "Tomato",
 * "Cedar Apple Rust" -> "Apple", "Apple___Cedar_apple_rust" -> "Apple"
 */
export function extractCropFromLabel(label) {
  const normalized = String(label ?? '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return 'Unknown';

  // Match known PlantVillage crop names anywhere in the label. Some disease
  // names start with another plant name (e.g. "Cedar Apple Rust" is an Apple
  // disease), and PlantVillage folder labels use underscores.
  const knownCrop = PLANTVILLAGE_CROPS.find(crop =>
    new RegExp(`\\b${crop}\\b`, 'i').test(normalized)
  );
  if (knownCrop) return knownCrop;

  // Handle "Healthy X" pattern for crops not in the list above
  if (/^healthy\s+/i.test(normalized)) {
    return normalized.replace(/^healthy\s+/i, '').replace(/\s+plant$/i, '').trim() || 'Unknown';
  }

  // Handle "X with Y" pattern
  const withMatch = normalized.match(/^(.+?)\s+with\s+/i);
  if (withMatch) {
    const cropPart = withMatch[1].replace(/\([^)]*\)/g, '').trim();
    return cropPart.split(/\s+/)[0] || 'Unknown';
  }

  // Fallback to the first word of "Crop Condition" or a bare label
  return normalized.split(/\s+/)[0] || 'Unknown';
}

/**
 * Preprocess image for MobileNetV2 ONNX model
 * - Resize to 224x224
 * - Normalize with mean=[0.5,0.5,0.5], std=[0.5,0.5,0.5] (maps pixels to [-1,1])
 * - Output: Float32Array [1, 3, 224, 224] in NCHW format
 */
export function preprocessImage(input, targetSize = 224, mean = [0.5, 0.5, 0.5], std = [0.5, 0.5, 0.5]) {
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
    throw new Error('Unsupported input type: expected HTMLCanvasElement, ImageBitmap, or ImageData');
  }
  
  const imageData = ctx.getImageData(0, 0, targetSize, targetSize);
  const { data } = imageData;
  
  // NCHW format: [1, 3, H, W]
  const tensor = new Float32Array(3 * targetSize * targetSize);
  const numPixels = targetSize * targetSize;
  
  for (let i = 0; i < numPixels; i++) {
    const r = data[i * 4] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    
    // Normalize: (pixel - mean) / std, maps [0,1] to [-1,1] with mean=0.5, std=0.5
    tensor[i] = (r - mean[0]) / std[0];
    tensor[numPixels + i] = (g - mean[1]) / std[1];
    tensor[2 * numPixels + i] = (b - mean[2]) / std[2];
  }
  
  return tensor;
}

/**
 * Configure the local ML action with custom paths
 * @param {LocalMlActionConfig} options - Configuration options
 */
export function configure(options = {}) {
  if (options.modelPath !== undefined) config.modelPath = options.modelPath;
  if (options.configPath !== undefined) config.configPath = options.configPath;
  if (options.preprocessorPath !== undefined) config.preprocessorPath = options.preprocessorPath;
  if (options.modelBaseUrl !== undefined) config.modelBaseUrl = options.modelBaseUrl;
  if (options.wasmBaseUrl !== undefined) config.wasmBaseUrl = options.wasmBaseUrl;
  if (options.inputSize !== undefined) config.inputSize = options.inputSize;
}

/**
 * Lazy-load ONNX session and config files
 * Returns { session, config, preprocessor } or throws on error
 */
async function loadModelResources() {
  if (cachedSession && cachedConfig && cachedPreprocessor) {
    return { session: cachedSession, config: cachedConfig, preprocessor: cachedPreprocessor };
  }
  
  if (loadError) {
    throw loadError;
  }
  
  if (isLoading) {
    // Wait for existing load to complete
    let attempts = 0;
    while (isLoading && attempts < 100) {
      await new Promise(r => setTimeout(r, 100));
      attempts++;
    }
    if (loadError) throw loadError;
    if (cachedSession && cachedConfig && cachedPreprocessor) {
      return { session: cachedSession, config: cachedConfig, preprocessor: cachedPreprocessor };
    }
    throw new Error('Model loading failed');
  }
  
  isLoading = true;
  
  try {
    // Resolve base URLs relative to document.baseURI
    const wasmBase = resolveBaseUrl(config.wasmBaseUrl);
    const modelBase = resolveBaseUrl(config.modelBaseUrl);
    
    // Dynamic import of self-hosted ONNX runtime using proper URL resolution
    const ort = await import(joinUrl(wasmBase, './vendor/ort/ort.wasm.min.mjs'));
    
    // Configure for single-threaded WASM (no COOP/COEP required)
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = joinUrl(wasmBase, './vendor/ort/');
    
    // Load config files in parallel using proper URL resolution
    const [configResp, preprocessorResp] = await Promise.all([
      fetch(joinUrl(modelBase, config.configPath)),
      fetch(joinUrl(modelBase, config.preprocessorPath))
    ]);
    
    if (!configResp.ok) throw new Error(`Failed to load config.json: ${configResp.status}`);
    if (!preprocessorResp.ok) throw new Error(`Failed to load preprocessor_config.json: ${preprocessorResp.status}`);
    
    const modelConfig = await configResp.json();
    const preprocessor = await preprocessorResp.json();
    
    // Create ONNX session using proper URL resolution
    const session = await ort.InferenceSession.create(joinUrl(modelBase, config.modelPath), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    });
    
    cachedSession = session;
    cachedConfig = modelConfig;
    cachedPreprocessor = preprocessor;
    
    return { session, config: modelConfig, preprocessor };
  } catch (err) {
    loadError = err;
    throw err;
  } finally {
    isLoading = false;
  }
}

/**
 * Create a generic local ML OAW action for any ONNX vision model
 * @param {LocalMlActionConfig} options - Configuration options
 * @returns {Promise<Object>} OAW action object
 */
export async function createLocalMlAction(options = {}) {
  const {
    modelPath = './models/model.onnx',
    configPath = './models/config.json',
    preprocessorPath = './models/preprocessor_config.json',
    modelBaseUrl,
    wasmBaseUrl,
    inputSize = 224,
    actionName = 'diagnose_leaf',
    actionDescription = 'Analyzes an image locally using ONNX. Zero bytes uploaded.',
    mockFallback = false
  } = options;
  
  // Apply configuration
  configure({ modelPath, configPath, preprocessorPath, modelBaseUrl, wasmBaseUrl, inputSize });
  
  // For Node.js test environment, return mock action
  if (mockFallback || typeof window === 'undefined') {
    return createMockAction(actionName);
  }
  
  return {
    name: actionName,
    description: actionDescription,
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {
        sample_id: {
          type: 'string',
          description: "Reference to image sample: 'uploaded' for user-uploaded image, or 'sample_1' through 'sample_5' for built-in test samples",
          enum: ['uploaded', 'sample_1', 'sample_2', 'sample_3', 'sample_4', 'sample_5']
        }
      }
    },
    async execute(args, context) {
      const startTime = performance.now();
      
      try {
        // Get image from context (page state holds the actual image data)
        const imageData = context?.imageData || context?.pageState?.currentImage;
        
        if (!imageData) {
          return {
            ok: false,
            reason: 'No image available. Please upload or select an image first.',
            image_bytes_uploaded: 0
          };
        }
        
        const { session, config: modelConfig, preprocessor } = await loadModelResources();
        
        const mean = preprocessor.image_mean || [0.5, 0.5, 0.5];
        const std = preprocessor.image_std || [0.5, 0.5, 0.5];
        const imageSize = config.inputSize || 224;
        
        const tensorData = preprocessImage(imageData, imageSize, mean, std);
        
        // Dynamic import for ort.Tensor
        const wasmBase = resolveBaseUrl(config.wasmBaseUrl);
        const ort = await import(joinUrl(wasmBase, './vendor/ort/ort.wasm.min.mjs'));
        const tensor = new ort.Tensor('float32', tensorData, [1, 3, imageSize, imageSize]);
        
        // Run inference
        const inputName = session.inputNames[0];
        const results = await session.run({ [inputName]: tensor });
        const outputName = session.outputNames[0];
        const output = results[outputName].data;
        
        // Post-process
        const { predictedClass, confidence, topK } = postprocessOutput(output, modelConfig.id2label, 3);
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

/**
 * Create the diagnose_leaf OAW action (convenience wrapper)
 * @deprecated Use createLocalMlAction() for more flexibility
 */
export async function createLeafDiagnosisAction(options = {}) {
  return createLocalMlAction({
    ...options,
    actionName: 'diagnose_leaf',
    actionDescription: 'Analyzes a crop leaf image locally in the browser using ONNX to detect plant diseases. Returns diagnosis with condition, confidence, severity band, and top predictions. Zero image bytes are uploaded - all inference happens locally.',
    modelPath: './models/leaf_model.onnx'
  });
}

/**
 * Create a mock action for Node.js testing
 * @param {string} actionName - Name for the action
 */
function createMockAction(actionName = 'diagnose_leaf') {
  const mockLabels = ['Apple Scab', 'Tomato with Late Blight', 'Healthy Grape Plant', 'Corn (Maize) with Common Rust'];
  
  return {
    name: actionName,
    description: 'Analyzes a crop leaf image locally in the browser using ONNX to detect plant diseases.',
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {
        sample_id: {
          type: 'string',
          description: "Reference to image sample: 'uploaded' or 'sample_1' through 'sample_5'",
          enum: ['uploaded', 'sample_1', 'sample_2', 'sample_3', 'sample_4', 'sample_5']
        }
      }
    },
    async execute(args) {
      const mockConfidence = 0.82 + Math.random() * 0.15;
      const mockLabel = mockLabels[Math.floor(Math.random() * mockLabels.length)];
      const inferenceMs = 150 + Math.floor(Math.random() * 100);
      
      return {
        crop: extractCropFromLabel(mockLabel),
        condition: mockLabel,
        confidence: Math.round(mockConfidence * 1000) / 1000,
        severity_band: getSeverityBand(mockConfidence, mockLabel),
        top_k: [
          { condition: mockLabel, probability: Math.round(mockConfidence * 1000) / 1000 },
          { condition: 'healthy', probability: 0.15 },
          { condition: 'rust', probability: 0.05 }
        ],
        inference_ms: inferenceMs,
        model_source: 'mock',
        image_bytes_uploaded: 0
      };
    }
  };
}

export default { 
  createLocalMlAction,
  createLeafDiagnosisAction, 
  postprocessOutput, 
  getSeverityBand, 
  preprocessImage,
  extractCropFromLabel,
  resolveBaseUrl,
  joinUrl,
  configure
};
