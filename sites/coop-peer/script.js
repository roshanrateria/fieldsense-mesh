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
    
    reservePickup(treatmentId, packs, farmerName) {
      const validation = validateReservationRequest({ treatment_id: treatmentId, packs, farmer_name: farmerName });
      if (!validation.valid) {
        return { ok: false, reason: validation.reason };
      }
      return createReservation(treatmentId, packs, farmerName);
    }
  };
}

export { App };
