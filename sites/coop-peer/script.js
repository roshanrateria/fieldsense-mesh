// Page script for Co-op Peer
// Exports App.page for site-actions.js

import { 
  checkStock, 
  calculateTotal, 
  generateHoldCode,
  validateReservationRequest,
  createReservation,
  getCoopState,
  getStockedTreatmentIds
} from './engines/inventory-engine.mjs';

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
      return getCoopState();
    },
    
    checkStock(treatmentId, packs = 1) {
      return checkStock(treatmentId, packs);
    },
    
    calculateTotal(packs, pricePerPack) {
      return calculateTotal(packs, pricePerPack);
    },
    
    reservePickup(treatmentId, packs, pickupToken, pickupLocation = 'MAIN') {
      const validation = validateReservationRequest({
        treatment_id: treatmentId,
        packs,
        pickup_token: pickupToken,
        pickup_location: pickupLocation
      });
      if (!validation.valid) {
        return { ok: false, reason: validation.errors.join('; ') };
      }
      return createReservation(treatmentId, packs, pickupToken, pickupLocation);
    }
  };
}

export { App };
