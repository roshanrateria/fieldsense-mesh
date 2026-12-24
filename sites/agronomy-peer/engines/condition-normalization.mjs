// Maps PlantVillage model id2label entries to normalized crop, condition, and treatment_id.
// This module bridges the ML model output (38 classes) to the agronomy-peer's deterministic engines.

import { getTreatmentId } from './treatment-ids.mjs';

// Map from PlantVillage id2label labels to normalized { crop, condition, treatment_id }
export const CONDITION_MAP = {
  // Apple (indices 0-3)
  'Apple Scab': { crop: 'apple', condition: 'scab', treatment_id: 'apple_scab' },
  'Apple with Black Rot': { crop: 'apple', condition: 'black_rot', treatment_id: 'apple_black_rot' },
  'Cedar Apple Rust': { crop: 'apple', condition: 'cedar_rust', treatment_id: 'cedar_apple_rust' },
  'Healthy Apple': { crop: 'apple', condition: 'healthy', treatment_id: 'healthy_apple' },

  // Blueberry (index 4)
  'Healthy Blueberry Plant': { crop: 'blueberry', condition: 'healthy', treatment_id: 'healthy_blueberry' },

  // Cherry (indices 5-6)
  'Cherry with Powdery Mildew': { crop: 'cherry', condition: 'powdery_mildew', treatment_id: 'cherry_powdery_mildew' },
  'Healthy Cherry Plant': { crop: 'cherry', condition: 'healthy', treatment_id: 'healthy_cherry' },

  // Corn (indices 7-10)
  'Corn (Maize) with Cercospora and Gray Leaf Spot': { crop: 'corn', condition: 'gray_leaf_spot', treatment_id: 'corn_gray_leaf_spot' },
  'Corn (Maize) with Common Rust': { crop: 'corn', condition: 'common_rust', treatment_id: 'corn_common_rust' },
  'Corn (Maize) with Northern Leaf Blight': { crop: 'corn', condition: 'northern_leaf_blight', treatment_id: 'corn_northern_leaf_blight' },
  'Healthy Corn (Maize) Plant': { crop: 'corn', condition: 'healthy', treatment_id: 'healthy_corn' },

  // Grape (indices 11-14)
  'Grape with Black Rot': { crop: 'grape', condition: 'black_rot', treatment_id: 'grape_black_rot' },
  'Grape with Esca (Black Measles)': { crop: 'grape', condition: 'esca', treatment_id: 'grape_esca' },
  'Grape with Isariopsis Leaf Spot': { crop: 'grape', condition: 'isariopsis_leaf_spot', treatment_id: 'grape_isariopsis_leaf_spot' },
  'Healthy Grape Plant': { crop: 'grape', condition: 'healthy', treatment_id: 'healthy_grape' },

  // Orange (index 15)
  'Orange with Citrus Greening': { crop: 'orange', condition: 'citrus_greening', treatment_id: 'orange_citrus_greening' },

  // Peach (indices 16-17)
  'Peach with Bacterial Spot': { crop: 'peach', condition: 'bacterial_spot', treatment_id: 'peach_bacterial_spot' },
  'Healthy Peach Plant': { crop: 'peach', condition: 'healthy', treatment_id: 'healthy_peach' },

  // Bell Pepper (indices 18-19)
  'Bell Pepper with Bacterial Spot': { crop: 'pepper', condition: 'bacterial_spot', treatment_id: 'pepper_bacterial_spot' },
  'Healthy Bell Pepper Plant': { crop: 'pepper', condition: 'healthy', treatment_id: 'healthy_pepper' },

  // Potato (indices 20-22)
  'Potato with Early Blight': { crop: 'potato', condition: 'early_blight', treatment_id: 'potato_early_blight' },
  'Potato with Late Blight': { crop: 'potato', condition: 'late_blight', treatment_id: 'potato_late_blight' },
  'Healthy Potato Plant': { crop: 'potato', condition: 'healthy', treatment_id: 'healthy_potato' },

  // Raspberry (index 23)
  'Healthy Raspberry Plant': { crop: 'raspberry', condition: 'healthy', treatment_id: 'healthy_raspberry' },

  // Soybean (index 24)
  'Healthy Soybean Plant': { crop: 'soybean', condition: 'healthy', treatment_id: 'healthy_soybean' },

  // Squash (index 25)
  'Squash with Powdery Mildew': { crop: 'squash', condition: 'powdery_mildew', treatment_id: 'squash_powdery_mildew' },

  // Strawberry (indices 26-27)
  'Strawberry with Leaf Scorch': { crop: 'strawberry', condition: 'leaf_scorch', treatment_id: 'strawberry_leaf_scorch' },
  'Healthy Strawberry Plant': { crop: 'strawberry', condition: 'healthy', treatment_id: 'healthy_strawberry' },

  // Tomato (indices 28-37)
  'Tomato with Bacterial Spot': { crop: 'tomato', condition: 'bacterial_spot', treatment_id: 'tomato_bacterial_spot' },
  'Tomato with Early Blight': { crop: 'tomato', condition: 'early_blight', treatment_id: 'tomato_early_blight' },
  'Tomato with Late Blight': { crop: 'tomato', condition: 'late_blight', treatment_id: 'tomato_late_blight' },
  'Tomato with Leaf Mold': { crop: 'tomato', condition: 'leaf_mold', treatment_id: 'tomato_leaf_mold' },
  'Tomato with Septoria Leaf Spot': { crop: 'tomato', condition: 'septoria_leaf_spot', treatment_id: 'tomato_septoria_leaf_spot' },
  'Tomato with Spider Mites or Two-spotted Spider Mite': { crop: 'tomato', condition: 'spider_mites', treatment_id: 'tomato_spider_mites' },
  'Tomato with Target Spot': { crop: 'tomato', condition: 'target_spot', treatment_id: 'tomato_target_spot' },
  'Tomato Yellow Leaf Curl Virus': { crop: 'tomato', condition: 'yellow_leaf_curl_virus', treatment_id: 'tomato_yellow_leaf_curl_virus' },
  'Tomato Mosaic Virus': { crop: 'tomato', condition: 'mosaic_virus', treatment_id: 'tomato_mosaic_virus' },
  'Healthy Tomato Plant': { crop: 'tomato', condition: 'healthy', treatment_id: 'healthy_tomato' }
};

/**
 * Normalize a PlantVillage id2label entry to crop, condition, and treatment_id.
 * @param {string} label - The PlantVillage label (e.g., "Tomato with Early Blight")
 * @returns {Object} Normalized result { crop, condition, treatment_id } or null if not found
 */
export function normalizeCondition(label) {
  return CONDITION_MAP[label] || null;
}

/**
 * Get all supported PlantVillage labels.
 * @returns {string[]} Array of all 38 PlantVillage labels
 */
export function getSupportedLabels() {
  return Object.keys(CONDITION_MAP);
}

/**
 * Check if a label is supported.
 * @param {string} label - The label to check
 * @returns {boolean} True if the label is in the CONDITION_MAP
 */
export function isSupportedLabel(label) {
  return label in CONDITION_MAP;
}
