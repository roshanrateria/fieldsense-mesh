// Page script for Outbreak Peer
// Exports App.page for site-actions.js

import {
  validateAnonymousSignal,
  checkAdvisories,
  generateSignalId,
  getOutbreakState
} from './engines/advisory-engine.mjs';

function initOriginPill() {
  const pill = document.getElementById('originPill');
  if (pill) pill.textContent = window.location.host;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initOriginPill, { once: true });
} else {
  initOriginPill();
}

class App {
  static page = {
    version: 1,
    
    getState() {
      return getOutbreakState();
    },
    
    checkAdvisories(gridCode, crop) {
      return checkAdvisories(gridCode, crop);
    },
    
    submitAnonymousSignal(payload) {
      const validation = validateAnonymousSignal(payload);
      if (!validation.valid) {
        return { ok: false, reason: validation.reason };
      }
      
      const signalId = generateSignalId(payload.grid_code, payload.condition, Date.now());
      
      return {
        ok: true,
        signal_id: signalId,
        grid_code: payload.grid_code,
        crop: payload.crop.toLowerCase(),
        condition: payload.condition.toLowerCase(),
        severity_band: payload.severity_band?.toLowerCase() || 'medium',
        recorded_at: new Date().toISOString()
      };
    }
  };
}

export { App };
