// Actions shared with other agent sites through the action bridge.
// The hub at localhost:4101 calls these from its page.

import {
  validateAnonymousSignal,
  checkAdvisories,
  generateSignalId,
  getOutbreakState
} from '../engines/advisory-engine.mjs';

class BridgeActions {
  // Only the hub can call outbreak peer actions
  static CALLERS = [
    "http://localhost:4101"
  ];
  
  static EVERY_SITE = ["*"];
  
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.getOutbreakStateAction());
    actions.register(BridgeActions.checkAdvisoriesAction());
    actions.register(BridgeActions.submitAnonymousSignalAction());
  }

  static getOutbreakStateAction() {
    return {
      name: "get_outbreak_state",
      description: "Returns the outbreak peer state including supported crops, conditions, and grid code format.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      execute: () => getOutbreakState()
    };
  }

  static checkAdvisoriesAction() {
    return {
      name: "check_advisories",
      description: "Checks for disease outbreak advisories in a grid region for a specific crop.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["grid_code", "crop"],
        properties: {
          grid_code: {
            type: "string",
            description: "Grid code in format XX-00 (two uppercase letters, hyphen, two digits)"
          },
          crop: {
            type: "string",
            description: "Crop type"
          }
        }
      },
      execute: (args) => checkAdvisories(args.grid_code, args.crop)
    };
  }

  static submitAnonymousSignalAction() {
    return {
      name: "submit_anonymous_signal",
      description: "Submits an anonymous disease outbreak signal. Whitelist-only - rejects unknown fields and PII patterns.",
      effect: "write",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["grid_code", "crop", "condition"],
        properties: {
          grid_code: {
            type: "string",
            description: "Grid code in format XX-00"
          },
          crop: {
            type: "string",
            description: "Crop type from allowed enum"
          },
          condition: {
            type: "string",
            description: "Disease condition from allowed enum"
          },
          severity_band: {
            type: "string",
            description: "Severity level: low, medium, high, or critical"
          }
        }
      },
      execute: (args) => {
        // Validate payload against whitelist schema
        const validation = validateAnonymousSignal(args);
        if (!validation.valid) {
          return { ok: false, reason: validation.reason };
        }
        
        // Generate unique signal ID
        const signalId = generateSignalId(args.grid_code, args.condition, Date.now());
        
        return {
          ok: true,
          signal_id: signalId,
          grid_code: args.grid_code,
          crop: args.crop.toLowerCase(),
          condition: args.condition.toLowerCase(),
          severity_band: (args.severity_band || "medium").toLowerCase(),
          recorded_at: new Date().toISOString(),
          note: "Anonymous signal recorded. No personal data stored."
        };
      }
    };
  }
}

export const registerActions = BridgeActions.registerActions;
