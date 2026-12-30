// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module".

import { normalizeCondition, isSupportedLabel } from './engines/condition-normalization.mjs';
import { getTreatmentInfo, isValidTreatmentId } from './engines/treatment-ids.mjs';

const DOSAGE_TABLE = {
  rust: {
    pesticide: { rate_l_per_ha: 1.5, pre_harvest_days: 14, max_applications: 3 },
    organic: { rate_l_per_ha: 3.0, pre_harvest_days: 7, max_applications: 5 }
  },
  blight: {
    pesticide: { rate_l_per_ha: 2.0, pre_harvest_days: 21, max_applications: 2 },
    organic: { rate_l_per_ha: 4.0, pre_harvest_days: 7, max_applications: 6 }
  },
  mosaic_virus: {
    pesticide: { rate_l_per_ha: 0, pre_harvest_days: 0, max_applications: 0, note: 'No chemical treatment - remove infected plants' },
    organic: { rate_l_per_ha: 0, pre_harvest_days: 0, max_applications: 0, note: 'Remove infected plants, control aphid vectors' }
  },
  powdery_mildew: {
    pesticide: { rate_l_per_ha: 1.0, pre_harvest_days: 7, max_applications: 4 },
    organic: { rate_l_per_ha: 2.5, pre_harvest_days: 3, max_applications: 8 }
  },
  healthy: {
    pesticide: { rate_l_per_ha: 0, pre_harvest_days: 0, max_applications: 0, note: 'No treatment needed' },
    organic: { rate_l_per_ha: 0, pre_harvest_days: 0, max_applications: 0, note: 'No treatment needed' }
  }
};

const agronomyState = {
  today: new Date().toISOString().split('T')[0],
  version: 1,
  supported_conditions: Object.keys(DOSAGE_TABLE)
};

/**
 * Maps normalized condition to legacy DOSAGE_TABLE condition.
 * @param {string} condition - Normalized condition (e.g., 'scab', 'early_blight')
 * @param {string} treatment_id - The treatment ID for context
 * @returns {string} Legacy condition key for DOSAGE_TABLE lookup
 */
function mapToLegacyCondition(condition, treatment_id) {
  // Direct matches
  if (condition === 'healthy') return 'healthy';
  if (condition === 'mosaic_virus') return 'mosaic_virus';
  
  // Rust conditions
  if (condition.includes('rust') || condition === 'common_rust' || condition === 'cedar_rust') {
    return 'rust';
  }
  
  // Blight conditions
  if (condition.includes('blight')) return 'blight';
  
  // Powdery mildew
  if (condition.includes('powdery_mildew')) return 'powdery_mildew';
  
  // Viral conditions - no spray
  if (treatment_id && treatment_id.includes('virus')) return 'mosaic_virus';
  
  // Fungal conditions that map to blight dosage
  if (['scab', 'black_rot', 'esca', 'isariopsis_leaf_spot', 'gray_leaf_spot', 
       'northern_leaf_blight', 'leaf_scorch', 'leaf_mold', 'septoria_leaf_spot', 
       'target_spot', 'citrus_greening'].includes(condition)) {
    return 'blight';
  }
  
  // Bacterial conditions
  if (condition === 'bacterial_spot') return 'blight';
  
  // Spider mites - treat like blight (pesticide)
  if (condition === 'spider_mites') return 'blight';
  
  // Default fallback
  return 'blight';
}

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getAgronomyStateAction());
    actions.register(SiteActions.calculateDosageAction());
  }

  static getAgronomyStateAction() {
    return {
      name: 'get_agronomy_state',
      description: 'Returns the agronomy peer state including supported disease conditions. Call it before dosage calculations.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      execute: () => ({ ...agronomyState })
    };
  }

  static calculateDosageAction() {
    return {
      name: 'calculate_dosage',
      description: 'Calculates safe pesticide or organic treatment dosage based on disease condition and field area. Returns application rate, total quantity, pre-harvest interval, and treatment_id. Call it when the visitor needs treatment recommendations.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['condition', 'area_ha'],
        properties: {
          condition: {
            type: 'string',
            description: 'Disease condition from leaf diagnosis (legacy enum or PlantVillage label).'
          },
          area_ha: {
            type: 'number',
            minimum: 0.1,
            maximum: 1000,
            description: 'Field area in hectares.'
          },
          treatment_type: {
            type: 'string',
            enum: ['pesticide', 'organic'],
            default: 'pesticide',
            description: 'Treatment type: pesticide or organic.'
          },
          plantvillage_label: {
            type: 'string',
            description: 'Optional PlantVillage id2label for normalization. If provided, takes precedence over condition.'
          }
        }
      },
      execute: (args) => {
        let treatment_id = null;
        let normalizedCondition = args.condition;
        
        // If PlantVillage label is provided, normalize it. Otherwise accept a
        // PlantVillage label passed directly as condition.
        const label = args.plantvillage_label || (normalizeCondition(args.condition) ? args.condition : null);
        if (label) {
          const normalized = normalizeCondition(label);
          if (normalized) {
            treatment_id = normalized.treatment_id;
            // Map to legacy condition for dosage lookup
            normalizedCondition = mapToLegacyCondition(normalized.condition, normalized.treatment_id);
          }
        }
        
        const entry = DOSAGE_TABLE[normalizedCondition];
        if (!entry) {
          return { ok: false, reason: `Unknown condition: ${normalizedCondition}` };
        }
        
        const treatment = entry[args.treatment_type || 'pesticide'];
        if (!treatment) {
          return { ok: false, reason: `Unknown treatment type: ${args.treatment_type}` };
        }
        
        const total_liters = treatment.rate_l_per_ha * args.area_ha;
        
        // Derive treatment_id from condition if not already set
        if (!treatment_id) {
          treatment_id = `unknown_${args.condition}`;
        }
        
        return {
          ok: true,
          condition: args.condition,
          treatment_type: args.treatment_type || 'pesticide',
          treatment_id: treatment_id,
          dosage: {
            rate_l_per_ha: treatment.rate_l_per_ha,
            total_liters: Math.round(total_liters * 100) / 100,
            pre_harvest_interval_days: treatment.pre_harvest_days,
            max_applications_per_season: treatment.max_applications
          },
          note: treatment.note || null
        };
      }
    };
  }
}

export const registerActions = SiteActions.registerActions;
