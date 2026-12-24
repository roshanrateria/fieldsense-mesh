// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module".

import { 
  checkStock, 
  calculateTotal, 
  generateHoldCode,
  validateReservationRequest,
  createReservation,
  getCoopState 
} from './engines/inventory-engine.mjs';

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getCoopStateAction());
    actions.register(SiteActions.checkStockAction());
    actions.register(SiteActions.reservePickupAction());
  }

  static getCoopStateAction() {
    return {
      name: 'get_coop_state',
      description: 'Returns the co-op peer state including pickup locations and supported treatments. Call it before checking stock or making reservations.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      execute: () => getCoopState()
    };
  }

  static checkStockAction() {
    return {
      name: 'check_stock',
      description: 'Check treatment availability and pricing at the co-op. Returns stock level, price per pack in paise, and availability status. Call it when the visitor needs to check if a treatment is in stock.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['treatment_id'],
        properties: {
          treatment_id: {
            type: 'string',
            description: 'Treatment ID from agronomy peer (e.g., tomato_early_blight, potato_late_blight)'
          },
          packs: {
            type: 'number',
            minimum: 1,
            maximum: 100,
            default: 1,
            description: 'Number of packs to check availability for (1 pack covers approximately 1 hectare)'
          }
        }
      },
      execute: (args) => checkStock(args.treatment_id, args.packs || 1)
    };
  }

  static reservePickupAction() {
    return {
      name: 'reserve_pickup',
      description: 'Reserve treatment packs for pickup at a co-op location. Returns a hold code valid for 24 hours. This action modifies inventory and requires explicit user consent through the browser dialog.',
      effect: 'write',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['treatment_id', 'packs', 'farmer_name', 'pickup_location'],
        properties: {
          treatment_id: {
            type: 'string',
            description: 'Treatment ID from agronomy peer (e.g., tomato_early_blight)'
          },
          packs: {
            type: 'number',
            minimum: 1,
            maximum: 100,
            description: 'Number of packs to reserve (1 pack covers approximately 1 hectare)'
          },
          farmer_name: {
            type: 'string',
            minLength: 1,
            maxLength: 100,
            description: 'Name of the farmer making the reservation'
          },
          pickup_location: {
            type: 'string',
            enum: ['MAIN', 'NORTH', 'SOUTH', 'EAST', 'WEST'],
            description: 'Co-op pickup location'
          }
        }
      },
      execute: (args) => createReservation(
        args.treatment_id,
        args.packs,
        args.farmer_name,
        args.pickup_location,
        Date.now()
      )
    };
  }
}

export const registerActions = SiteActions.registerActions;
