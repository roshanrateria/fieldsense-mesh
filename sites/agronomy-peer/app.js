// Agronomy Peer - Deterministic dosage calculations
// Pure functions for pesticide/organic treatment recommendations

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

function calculateDosage(condition, area_ha, treatment_type = 'pesticide') {
  const entry = DOSAGE_TABLE[condition];
  if (!entry) {
    return { ok: false, reason: `Unknown condition: ${condition}` };
  }
  
  const treatment = entry[treatment_type];
  if (!treatment) {
    return { ok: false, reason: `Unknown treatment type: ${treatment_type}` };
  }
  
  const total_liters = treatment.rate_l_per_ha * area_ha;
  
  return {
    ok: true,
    condition,
    treatment_type,
    dosage: {
      rate_l_per_ha: treatment.rate_l_per_ha,
      total_liters: Math.round(total_liters * 100) / 100,
      pre_harvest_interval_days: treatment.pre_harvest_days,
      max_applications_per_season: treatment.max_applications
    },
    note: treatment.note || null
  };
}

const action = {
  name: 'calculate_dosage',
  description: 'Calculates safe pesticide or organic treatment dosage based on disease condition and field area. Returns application rate, total quantity, and pre-harvest interval.',
  effect: 'read',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['condition', 'area_ha'],
    properties: {
      condition: {
        type: 'string',
        enum: ['healthy', 'rust', 'blight', 'mosaic_virus', 'powdery_mildew'],
        description: 'Disease condition from leaf diagnosis'
      },
      area_ha: {
        type: 'number',
        minimum: 0.1,
        maximum: 1000,
        description: 'Field area in hectares'
      },
      treatment_type: {
        type: 'string',
        enum: ['pesticide', 'organic'],
        default: 'pesticide',
        description: 'Treatment type: pesticide or organic'
      }
    }
  },
  execute(args) {
    return calculateDosage(args.condition, args.area_ha, args.treatment_type || 'pesticide');
  }
};

function registerActions(actions) {
  actions.register(action);
}

export { registerActions, calculateDosage, action as calculateDosageAction };
