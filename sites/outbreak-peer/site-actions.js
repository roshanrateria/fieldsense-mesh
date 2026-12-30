// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module".

import {
  validateAnonymousSignal,
  checkAdvisories,
  generateSignalId,
  getOutbreakState
} from './engines/advisory-engine.mjs';

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getOutbreakStateAction());
    actions.register(SiteActions.checkAdvisoriesAction());
    actions.register(SiteActions.submitAnonymousSignalAction());
  }

  static getOutbreakStateAction() {
    return {
      name: 'get_outbreak_state',
      description: 'Returns the outbreak peer state including supported crops, conditions, severity bands, and grid code format. Call it before checking advisories or submitting signals.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      execute: () => getOutbreakState()
    };
  }

  static checkAdvisoriesAction() {
    return {
      name: 'check_advisories',
      description: 'Checks for disease outbreak advisories and relief programs in a grid region for a specific crop. Returns alerts and available support programs.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['grid_code', 'crop'],
        properties: {
          grid_code: {
            type: 'string',
            description: 'Grid code in format XX-00 (two uppercase letters, hyphen, two digits, e.g., MH-12)'
          },
          crop: {
            type: 'string',
            description: 'Crop type (e.g., tomato, potato, grape, apple)'
          }
        }
      },
      execute: (args) => checkAdvisories(args.grid_code, args.crop)
    };
  }

  static submitAnonymousSignalAction() {
    return {
      name: 'submit_anonymous_signal',
      description: 'Submits an anonymous regional disease outbreak signal. STRICTLY WHITELIST-ONLY: rejects unknown fields, enforces grid_code format, validates crop/condition enums, and rejects all PII patterns (phone, email, GPS coordinates, image data). This is an irreversible operation.',
      effect: 'irreversible',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['grid_code', 'crop', 'condition'],
        properties: {
          grid_code: {
            type: 'string',
            description: 'Grid code in format XX-00 (two uppercase letters, hyphen, two digits). Examples: MH-12, KA-05, PB-22.'
          },
          crop: {
            type: 'string',
            description: 'Crop type from allowed enum. Call get_outbreak_state for full list. Examples: tomato, potato, grape, apple.'
          },
          condition: {
            type: 'string',
            description: 'Disease condition from allowed enum. Call get_outbreak_state for full list. Examples: rust, blight, late_blight, powdery_mildew.'
          },
          severity_band: {
            type: 'string',
            description: 'Optional severity level. One of: low, medium, high, critical. Defaults to medium if not specified.'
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
        
        // In production, this would persist to a database
        // For now, we just return the recorded signal
        return {
          ok: true,
          signal_id: signalId,
          grid_code: args.grid_code,
          crop: args.crop.toLowerCase(),
          condition: args.condition.toLowerCase(),
          severity_band: (args.severity_band || 'medium').toLowerCase(),
          recorded_at: new Date().toISOString(),
          note: 'Anonymous signal recorded. No personal data stored.'
        };
      }
    };
  }
}

export const registerActions = SiteActions.registerActions;
