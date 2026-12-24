/**
 * OAW Local ML Action - TypeScript Definitions
 * 
 * Bind any local ONNX vision model as a zero-upload OAW website_* action.
 */

/**
 * Configuration for creating a local ML action
 */
export interface LocalMlActionConfig {
  /** Path to the ONNX model file (relative to modelBaseUrl) */
  modelPath?: string;
  /** Path to the model config JSON (contains id2label mapping) */
  configPath?: string;
  /** Path to the preprocessor config JSON (contains image_mean, image_std) */
  preprocessorPath?: string;
  /** Base URL for model files (defaults to document.baseURI) */
  modelBaseUrl?: string;
  /** Base URL for ONNX WASM files (defaults to document.baseURI) */
  wasmBaseUrl?: string;
  /** Input image size for the model (default: 224) */
  inputSize?: number;
  /** Name for the OAW action (default: 'diagnose_leaf') */
  actionName?: string;
  /** Description for the OAW action */
  actionDescription?: string;
  /** Return a mock action for Node.js testing (default: false) */
  mockFallback?: boolean;
}

/**
 * Result from local ML diagnosis
 */
export interface DiagnosisResult {
  /** Extracted crop name from the predicted label */
  crop: string;
  /** Full predicted condition/label */
  condition: string;
  /** Confidence score (0-1) */
  confidence: number;
  /** Severity classification based on confidence and condition */
  severity_band: 'none' | 'low' | 'medium' | 'high';
  /** Top-k predictions with probabilities */
  top_k: Array<{
    condition: string;
    probability: number;
  }>;
  /** Inference time in milliseconds */
  inference_ms: number;
  /** Model source identifier */
  model_source: string;
  /** Always 0 - zero bytes uploaded for privacy */
  image_bytes_uploaded: 0;
  /** Present only on error */
  ok?: false;
  reason?: string;
}

/**
 * Post-processed output from model inference
 */
export interface PostprocessOutput {
  predictedClass: string;
  confidence: number;
  topK: Array<{
    condition: string;
    probability: number;
  }>;
}

/**
 * Create a local ML OAW action for any ONNX vision model
 * 
 * @param config - Configuration options for the action
 * @returns OAW action object ready for registration
 * 
 * @example
 * // 15-line quickstart
 * import { createLocalMlAction } from '@oaw/local-ml-action';
 * 
 * const action = await createLocalMlAction({
 *   modelPath: './models/leaf_model.onnx',
 *   configPath: './models/config.json',
 *   preprocessorPath: './models/preprocessor_config.json',
 *   actionName: 'diagnose_leaf'
 * });
 * 
 * // Register with OAW runtime (sync, before session starts)
 * window.oawActions = window.oawActions || {};
 * window.oawActions.diagnose_leaf = action;
 */
export function createLocalMlAction(config?: LocalMlActionConfig): Promise<Object>;

/**
 * Create the standard diagnose_leaf action (convenience wrapper)
 * @deprecated Use createLocalMlAction() for more flexibility
 */
export function createLeafDiagnosisAction(options?: { mockFallback?: boolean }): Promise<Object>;

/**
 * Resolve a URL relative to document.baseURI
 * Enables deployment on root domains or GitHub Pages subpaths
 * @param override - Optional explicit override URL
 * @returns Base URL without trailing slash
 */
export function resolveBaseUrl(override?: string): string;

/**
 * Configure the local ML action module
 * @param options - Configuration options
 */
export function configure(options?: Partial<LocalMlActionConfig>): void;

/**
 * Apply softmax to logits and get top-k predictions
 * @param output - Raw model output logits
 * @param id2label - Mapping from class index to label
 * @param topK - Number of top predictions to return (default: 3)
 */
export function postprocessOutput(
  output: Float32Array,
  id2label: Record<string, string>,
  topK?: number
): PostprocessOutput;

/**
 * Determine severity band based on confidence and condition
 */
export function getSeverityBand(
  confidence: number,
  condition: string
): 'none' | 'low' | 'medium' | 'high';

/**
 * Preprocess image for MobileNetV2-style ONNX models
 * @param input - Canvas, ImageBitmap, or ImageData
 * @param targetSize - Target image dimension (default: 224)
 * @param mean - Normalization mean values (default: [0.5, 0.5, 0.5])
 * @param std - Normalization std values (default: [0.5, 0.5, 0.5])
 * @returns Float32Array in NCHW format [1, 3, H, W]
 */
export function preprocessImage(
  input: HTMLCanvasElement | ImageBitmap | ImageData,
  targetSize?: number,
  mean?: [number, number, number],
  std?: [number, number, number]
): Float32Array;

/**
 * Extract crop name from a PlantVillage-style label
 * @param label - Full condition label (e.g., "Tomato with Late Blight")
 * @returns Extracted crop name (e.g., "Tomato")
 */
export function extractCropFromLabel(label: string): string;
