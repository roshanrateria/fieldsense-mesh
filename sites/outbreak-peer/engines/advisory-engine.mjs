// Advisory Engine - Whitelist-only PII guard for anonymous outbreak signals
// All inputs are strictly validated - no free-text fields, no PII accepted

// Allowed crop enum (subset of PlantVillage crops)
const ALLOWED_CROPS = [
  'apple',
  'blueberry',
  'cherry',
  'corn',
  'grape',
  'orange',
  'peach',
  'pepper',
  'potato',
  'raspberry',
  'soybean',
  'squash',
  'strawberry',
  'tomato'
];

// Allowed condition enum (normalized disease/pest conditions)
const ALLOWED_CONDITIONS = [
  'healthy',
  'rust',
  'blight',
  'mosaic_virus',
  'powdery_mildew',
  'scab',
  'black_rot',
  'esca',
  'isariopsis_leaf_spot',
  'gray_leaf_spot',
  'northern_leaf_blight',
  'leaf_scorch',
  'leaf_mold',
  'septoria_leaf_spot',
  'target_spot',
  'citrus_greening',
  'bacterial_spot',
  'spider_mites',
  'early_blight',
  'late_blight',
  'yellow_leaf_curl_virus',
  'leaf_blight',
  'apple_rust',
  'cedar_rust',
  'common_rust'
];

// Allowed severity bands
const ALLOWED_SEVERITY_BANDS = ['low', 'medium', 'high', 'critical'];

// Grid code regex: exactly two uppercase letters, hyphen, exactly two digits (e.g., "MH-12")
const GRID_CODE_REGEX = /^[A-Z]{2}-\d{2}$/;

// PII rejection patterns
const PHONE_REGEX = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}|\d{10,}|\+\d{10,}/;
const EMAIL_REGEX = /@[^\s]+\.[^\s]+/;
const GPS_DECIMAL_REGEX = /[-+]?\d{1,3}\.\d+,\s*[-+]?\d{1,3}\.\d+/;
const GPS_DMS_REGEX = /\d{1,3}°\s*\d{1,2}['']?\s*\d{1,2}(?:\.\d+)?[""]?\s*[NSEW]/i;
const IMAGE_DATA_URI_REGEX = /^data:image\//i;

/**
 * Validates grid code format.
 * @param {string} gridCode - The grid code to validate
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateGridCode(gridCode) {
  if (typeof gridCode !== 'string') {
    return { valid: false, reason: 'grid_code must be a string' };
  }
  if (!GRID_CODE_REGEX.test(gridCode)) {
    return { valid: false, reason: 'grid_code must match format XX-00 (two uppercase letters, hyphen, two digits)' };
  }
  return { valid: true };
}

/**
 * Validates crop against allowed enum.
 * @param {string} crop - The crop to validate
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateCrop(crop) {
  if (typeof crop !== 'string') {
    return { valid: false, reason: 'crop must be a string' };
  }
  if (!ALLOWED_CROPS.includes(crop.toLowerCase())) {
    return { valid: false, reason: `crop must be one of: ${ALLOWED_CROPS.join(', ')}` };
  }
  return { valid: true };
}

/**
 * Validates condition against allowed enum.
 * @param {string} condition - The condition to validate
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateCondition(condition) {
  if (typeof condition !== 'string') {
    return { valid: false, reason: 'condition must be a string' };
  }
  if (!ALLOWED_CONDITIONS.includes(condition.toLowerCase())) {
    return { valid: false, reason: `condition must be one of: ${ALLOWED_CONDITIONS.slice(0, 5).join(', ')}... (${ALLOWED_CONDITIONS.length} total)` };
  }
  return { valid: true };
}

/**
 * Validates severity band against allowed enum.
 * @param {string} severityBand - The severity band to validate
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateSeverityBand(severityBand) {
  if (typeof severityBand !== 'string') {
    return { valid: false, reason: 'severity_band must be a string' };
  }
  if (!ALLOWED_SEVERITY_BANDS.includes(severityBand.toLowerCase())) {
    return { valid: false, reason: `severity_band must be one of: ${ALLOWED_SEVERITY_BANDS.join(', ')}` };
  }
  return { valid: true };
}

/**
 * Checks for PII patterns in a string value.
 * @param {string} value - The value to check
 * @returns {{ hasPII: boolean, reason?: string }}
 */
export function detectPII(value) {
  if (typeof value !== 'string') {
    return { hasPII: false };
  }
  
  if (PHONE_REGEX.test(value)) {
    return { hasPII: true, reason: 'Phone number pattern detected - not allowed' };
  }
  if (EMAIL_REGEX.test(value)) {
    return { hasPII: true, reason: 'Email pattern detected - not allowed' };
  }
  if (GPS_DECIMAL_REGEX.test(value)) {
    return { hasPII: true, reason: 'GPS decimal coordinates detected - not allowed' };
  }
  if (GPS_DMS_REGEX.test(value)) {
    return { hasPII: true, reason: 'GPS DMS coordinates detected - not allowed' };
  }
  if (IMAGE_DATA_URI_REGEX.test(value)) {
    return { hasPII: true, reason: 'Image data URI detected - not allowed' };
  }
  
  return { hasPII: false };
}

/**
 * Recursively checks an object for PII patterns.
 * @param {any} obj - The object to check
 * @param {string} path - The path for error messages
 * @returns {{ hasPII: boolean, reason?: string }}
 */
function deepDetectPII(obj, path = '') {
  if (typeof obj === 'string') {
    return detectPII(obj);
  }
  
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const result = deepDetectPII(obj[i], `${path}[${i}]`);
      if (result.hasPII) return result;
    }
    return { hasPII: false };
  }
  
  if (obj && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj)) {
      const fullPath = path ? `${path}.${key}` : key;
      const result = deepDetectPII(value, fullPath);
      if (result.hasPII) return result;
    }
  }
  
  return { hasPII: false };
}

/**
 * Validates an anonymous signal payload against whitelist schema.
 * Rejects unknown keys, enforces field constraints, and detects PII.
 * 
 * @param {object} payload - The signal payload to validate
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateAnonymousSignal(payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, reason: 'Payload must be an object' };
  }
  
  const allowedKeys = ['grid_code', 'crop', 'condition', 'severity_band'];
  const payloadKeys = Object.keys(payload);
  
  // Check for unknown keys (whitelist enforcement)
  for (const key of payloadKeys) {
    if (!allowedKeys.includes(key)) {
      return { valid: false, reason: `Unknown field "${key}" - only ${allowedKeys.join(', ')} are allowed` };
    }
  }
  
  // Validate grid_code (required)
  if (!payload.grid_code) {
    return { valid: false, reason: 'grid_code is required' };
  }
  const gridResult = validateGridCode(payload.grid_code);
  if (!gridResult.valid) return gridResult;
  
  // Validate crop (required)
  if (!payload.crop) {
    return { valid: false, reason: 'crop is required' };
  }
  const cropResult = validateCrop(payload.crop);
  if (!cropResult.valid) return cropResult;
  
  // Validate condition (required)
  if (!payload.condition) {
    return { valid: false, reason: 'condition is required' };
  }
  const conditionResult = validateCondition(payload.condition);
  if (!conditionResult.valid) return conditionResult;
  
  // Validate severity_band (optional, but if present must be valid)
  if (payload.severity_band !== undefined) {
    const severityResult = validateSeverityBand(payload.severity_band);
    if (!severityResult.valid) return severityResult;
  }
  
  // Deep PII scan on all string values
  const piiResult = deepDetectPII(payload);
  if (piiResult.hasPII) {
    return { valid: false, reason: piiResult.reason };
  }
  
  return { valid: true };
}

/**
 * Checks for advisories in a grid region for a specific crop.
 * @param {string} gridCode - The grid code (e.g., "MH-12")
 * @param {string} crop - The crop type
 * @returns {{ alerts: object[], relief_programs: object[] }}
 */
export function checkAdvisories(gridCode, crop) {
  const alerts = [];
  const reliefPrograms = [];
  
  // Validate inputs
  const gridResult = validateGridCode(gridCode);
  if (!gridResult.valid) {
    return { alerts: [], relief_programs: [], error: gridResult.reason };
  }
  
  const cropResult = validateCrop(crop);
  if (!cropResult.valid) {
    return { alerts: [], relief_programs: [], error: cropResult.reason };
  }
  
  // Static advisory data (in production, this would query a database)
  // Sample alerts based on region patterns
  if (gridCode.startsWith('MH')) {
    if (crop === 'tomato' || crop === 'potato') {
      alerts.push({
        type: 'disease_outbreak',
        condition: 'late_blight',
        severity: 'high',
        affected_area: 'Maharashtra region',
        advisory: 'Monitor for late blight symptoms. Apply preventive fungicide if conditions are favorable.'
      });
    }
    if (crop === 'grape') {
      alerts.push({
        type: 'disease_outbreak',
        condition: 'powdery_mildew',
        severity: 'medium',
        affected_area: 'Nasik grape belt',
        advisory: 'Powdery mildew pressure increasing. Consider preventive sulfur applications.'
      });
    }
  }
  
  if (gridCode.startsWith('KA')) {
    if (crop === 'tomato') {
      alerts.push({
        type: 'disease_outbreak',
        condition: 'bacterial_spot',
        severity: 'medium',
        affected_area: 'Karnataka tomato growing areas',
        advisory: 'Bacterial spot reported. Avoid overhead irrigation.'
      });
    }
  }
  
  if (gridCode.startsWith('PB')) {
    if (crop === 'wheat' || crop === 'rice') {
      reliefPrograms.push({
        name: 'PM-KISAN',
        description: 'Direct income support of ₹6000 per year for farmer families',
        eligibility: 'All farmer families with cultivable land up to 2 hectares',
        url: 'https://pmkisan.gov.in'
      });
    }
  }
  
  return {
    grid_code: gridCode,
    crop: crop,
    alerts,
    relief_programs: reliefPrograms
  };
}

/**
 * Generates a unique signal ID from grid code, condition, and timestamp.
 * @param {string} gridCode - The grid code
 * @param {string} condition - The disease condition
 * @param {number} timestamp - Unix timestamp in milliseconds
 * @returns {string} Unique signal ID
 */
export function generateSignalId(gridCode, condition, timestamp) {
  const date = new Date(timestamp);
  const dateStr = date.toISOString().split('T')[0].replace(/-/g, '');
  const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `SIG-${gridCode}-${condition.toUpperCase()}-${dateStr}-${randomSuffix}`;
}

/**
 * Returns the current outbreak peer state.
 * @returns {object}
 */
export function getOutbreakState() {
  return {
    today: new Date().toISOString().split('T')[0],
    version: 1,
    supported_crops: ALLOWED_CROPS,
    supported_conditions: ALLOWED_CONDITIONS,
    severity_bands: ALLOWED_SEVERITY_BANDS,
    grid_code_format: 'XX-00 (two uppercase letters, hyphen, two digits)'
  };
}

// Export constants for testing
export const CONSTANTS = {
  ALLOWED_CROPS,
  ALLOWED_CONDITIONS,
  ALLOWED_SEVERITY_BANDS,
  GRID_CODE_REGEX
};
