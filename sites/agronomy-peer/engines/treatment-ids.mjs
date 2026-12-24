// Canonical treatment IDs shared between agronomy-peer and coop-peer.
// Each treatment_id maps to sprayable status, category, and optional advisory.
// This module is the contract between agronomy (dosage) and coop (inventory).

export const TREATMENT_IDS = {
  // Healthy conditions - no treatment needed
  healthy_apple: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_blueberry: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_cherry: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_corn: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_grape: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_peach: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_pepper: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_potato: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_raspberry: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_soybean: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_strawberry: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },
  healthy_tomato: { sprayable: false, category: 'healthy', advisory: 'No treatment needed - plant is healthy' },

  // Fungal diseases - fungicide treatment
  apple_scab: { sprayable: true, category: 'fungal' },
  apple_black_rot: { sprayable: true, category: 'fungal' },
  cedar_apple_rust: { sprayable: true, category: 'fungal' },
  cherry_powdery_mildew: { sprayable: true, category: 'fungal' },
  corn_gray_leaf_spot: { sprayable: true, category: 'fungal' },
  corn_common_rust: { sprayable: true, category: 'fungal' },
  corn_northern_leaf_blight: { sprayable: true, category: 'fungal' },
  grape_black_rot: { sprayable: true, category: 'fungal' },
  grape_esca: { sprayable: true, category: 'fungal' },
  grape_isariopsis_leaf_spot: { sprayable: true, category: 'fungal' },
  peach_bacterial_spot: { sprayable: true, category: 'bacterial' },
  pepper_bacterial_spot: { sprayable: true, category: 'bacterial' },
  potato_early_blight: { sprayable: true, category: 'fungal' },
  potato_late_blight: { sprayable: true, category: 'fungal' },
  squash_powdery_mildew: { sprayable: true, category: 'fungal' },
  strawberry_leaf_scorch: { sprayable: true, category: 'fungal' },
  tomato_bacterial_spot: { sprayable: true, category: 'bacterial' },
  tomato_early_blight: { sprayable: true, category: 'fungal' },
  tomato_late_blight: { sprayable: true, category: 'fungal' },
  tomato_leaf_mold: { sprayable: true, category: 'fungal' },
  tomato_septoria_leaf_spot: { sprayable: true, category: 'fungal' },
  tomato_spider_mites: { sprayable: true, category: 'pest' },
  tomato_target_spot: { sprayable: true, category: 'fungal' },

  // Viral diseases - NO SPRAY treatment (remove infected plants)
  tomato_yellow_leaf_curl_virus: {
    sprayable: false,
    category: 'viral_nospray',
    advisory: 'No chemical treatment - remove infected plants, control whitefly vectors'
  },
  tomato_mosaic_virus: {
    sprayable: false,
    category: 'viral_nospray',
    advisory: 'No chemical treatment - remove infected plants, sanitize tools'
  },

  // Bacterial disease with special handling
  orange_citrus_greening: {
    sprayable: false,
    category: 'bacterial_nospray',
    advisory: 'No effective chemical treatment - remove infected trees, control psyllid vectors'
  }
};

/**
 * Get treatment ID for a crop-condition pair.
 * @param {string} crop - Normalized crop name (lowercase, underscored)
 * @param {string} condition - Normalized condition name (lowercase, underscored)
 * @returns {string} The treatment_id slug
 */
export function getTreatmentId(crop, condition) {
  if (condition === 'healthy') {
    return `healthy_${crop}`;
  }

  // Map specific conditions to their treatment IDs
  const conditionToId = {
    // Apple
    'apple_scab': 'apple_scab',
    'black_rot': 'apple_black_rot',
    'cedar_apple_rust': 'cedar_apple_rust',
    // Cherry
    'powdery_mildew': 'cherry_powdery_mildew', // context-dependent, but cherry for now
    // Corn
    'cercospora_gray_leaf_spot': 'corn_gray_leaf_spot',
    'gray_leaf_spot': 'corn_gray_leaf_spot',
    'common_rust': 'corn_common_rust',
    'northern_leaf_blight': 'corn_northern_leaf_blight',
    // Grape
    'grape_black_rot': 'grape_black_rot',
    'esca': 'grape_esca',
    'isariopsis_leaf_spot': 'grape_isariopsis_leaf_spot',
    // Orange
    'citrus_greening': 'orange_citrus_greening',
    // Peach
    'peach_bacterial_spot': 'peach_bacterial_spot',
    // Pepper
    'pepper_bacterial_spot': 'pepper_bacterial_spot',
    // Potato
    'potato_early_blight': 'potato_early_blight',
    'potato_late_blight': 'potato_late_blight',
    // Squash
    'squash_powdery_mildew': 'squash_powdery_mildew',
    // Strawberry
    'leaf_scorch': 'strawberry_leaf_scorch',
    // Tomato
    'tomato_bacterial_spot': 'tomato_bacterial_spot',
    'tomato_early_blight': 'tomato_early_blight',
    'tomato_late_blight': 'tomato_late_blight',
    'leaf_mold': 'tomato_leaf_mold',
    'septoria_leaf_spot': 'tomato_septoria_leaf_spot',
    'spider_mites': 'tomato_spider_mites',
    'target_spot': 'tomato_target_spot',
    'yellow_leaf_curl_virus': 'tomato_yellow_leaf_curl_virus',
    'mosaic_virus': 'tomato_mosaic_virus'
  };

  // Try direct lookup first
  if (conditionToId[condition]) {
    return conditionToId[condition];
  }

  // Fall back to crop_condition pattern
  return `${crop}_${condition}`;
}

/**
 * Check if a treatment ID exists in the canonical map.
 * @param {string} treatmentId - The treatment ID to check
 * @returns {boolean} True if the treatment ID is valid
 */
export function isValidTreatmentId(treatmentId) {
  return treatmentId in TREATMENT_IDS;
}

/**
 * Get treatment info for a treatment ID.
 * @param {string} treatmentId - The treatment ID
 * @returns {Object|undefined} The treatment info or undefined if not found
 */
export function getTreatmentInfo(treatmentId) {
  return TREATMENT_IDS[treatmentId];
}
