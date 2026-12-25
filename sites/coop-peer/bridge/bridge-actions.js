// Actions shared with other agent sites through the action bridge.
// The hub at localhost:4101 calls these from its page.

import { 
  checkStock, 
  calculateTotal, 
  generateHoldCode,
  validateReservationRequest,
  createReservation,
  getCoopState 
} from '../engines/inventory-engine.mjs';

class BridgeActions {
  static CALLERS = [
    "http://localhost:4101"
  ];
  
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.getCoopStateAction());
    actions.register(BridgeActions.checkStockAction());
    actions.register(BridgeActions.reservePickupAction());
  }

  static getCoopStateAction() {
    return {
      name: "get_coop_state",
      description: "Returns the co-op peer state including pickup locations and supported treatments.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      execute: () => getCoopState()
    };
  }

  static checkStockAction() {
    return {
      name: "check_stock",
      description: "Check treatment availability and pricing at the co-op. Returns stock level, price per pack in paise, and availability status.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["treatment_id"],
        properties: {
          treatment_id: {
            type: "string",
            description: "Treatment ID from agronomy peer (e.g., tomato_early_blight)"
          },
          packs: {
            type: "number",
            minimum: 1,
            maximum: 100,
            default: 1,
            description: "Number of packs to check"
          }
        }
      },
      execute: (args) => checkStock(args.treatment_id, args.packs || 1)
    };
  }

  static reservePickupAction() {
    return {
      name: "reserve_pickup",
      description: "Reserve treatment packs for pickup at a co-op location. Returns a hold code valid for 24 hours. This action modifies inventory.",
      effect: "write",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["treatment_id", "packs", "farmer_name", "pickup_location"],
        properties: {
          treatment_id: {
            type: "string",
            description: "Treatment ID from agronomy peer"
          },
          packs: {
            type: "number",
            minimum: 1,
            maximum: 100,
            description: "Number of packs to reserve"
          },
          farmer_name: {
            type: "string",
            minLength: 1,
            maxLength: 100,
            description: "Name of the farmer making the reservation"
          },
          pickup_location: {
            type: "string",
            enum: ["MAIN", "NORTH", "SOUTH", "EAST", "WEST"],
            description: "Co-op pickup location"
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

export const registerActions = BridgeActions.registerActions;
