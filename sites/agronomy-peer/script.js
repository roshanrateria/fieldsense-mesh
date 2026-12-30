// Page script for Agronomy Peer
// Exports App.page for site-actions.js

function initOriginPill() {
  const pill = document.getElementById('originPill');
  if (pill) pill.textContent = window.location.host;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initOriginPill, { once: true });
} else {
  initOriginPill();
}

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

class App {
  static page = {
    version: 1,
    
    getState() {
      return {
        today: new Date().toISOString().split('T')[0],
        version: this.version,
        supported_conditions: Object.keys(DOSAGE_TABLE)
      };
    },
    
    calculateDosage(condition, area_ha, treatment_type = 'pesticide') {
      const entry = DOSAGE_TABLE[condition];
      if (!entry) return { ok: false, reason: `Unknown condition: ${condition}` };
      
      const treatment = entry[treatment_type];
      if (!treatment) return { ok: false, reason: `Unknown treatment type: ${treatment_type}` };
      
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
  };
}

export { App };
