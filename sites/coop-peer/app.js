// Co-op Peer - Deterministic inventory calculations
// Pure functions for stock checking and reservation holds

import { 
  checkStock, 
  calculateTotal, 
  generateHoldCode,
  validateReservationRequest,
  createReservation,
  getCoopState 
} from './engines/inventory-engine.mjs';

export { 
  checkStock, 
  calculateTotal, 
  generateHoldCode,
  validateReservationRequest,
  createReservation,
  getCoopState 
};

const action = {
  name: 'check_stock',
  description: 'Check treatment availability and pricing at the co-op.',
  effect: 'read',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['treatment_id'],
    properties: {
      treatment_id: {
        type: 'string',
        description: 'Treatment ID from agronomy peer (e.g., tomato_early_blight)'
      },
      packs: {
        type: 'number',
        minimum: 1,
        maximum: 100,
        default: 1,
        description: 'Number of packs to check (1 pack ≈ 1 hectare coverage)'
      }
    }
  },
  execute(args) {
    return checkStock(args.treatment_id, args.packs || 1);
  }
};

function registerActions(actions) {
  actions.register(action);
}

export { registerActions, action as checkStockAction };
