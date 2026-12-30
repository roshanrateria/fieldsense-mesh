// Outbreak Peer - Anonymous regional disease signal reporting
// Exports engine functions for testing

import {
  validateAnonymousSignal,
  checkAdvisories,
  generateSignalId,
  getOutbreakState,
  validateGridCode,
  validateCrop,
  validateCondition,
  validateSeverityBand,
  detectPII
} from './engines/advisory-engine.mjs';

export {
  validateAnonymousSignal,
  checkAdvisories,
  generateSignalId,
  getOutbreakState,
  validateGridCode,
  validateCrop,
  validateCondition,
  validateSeverityBand,
  detectPII
};

// Action definitions for site-actions.js compatibility
const actions = {
  get_outbreak_state: {
    name: 'get_outbreak_state',
    description: 'Returns the outbreak peer state including supported crops, conditions, and grid code format.',
    effect: 'read',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    },
    execute: () => getOutbreakState()
  },
  
  check_advisories: {
    name: 'check_advisories',
    description: 'Checks for disease outbreak advisories in a grid region for a specific crop.',
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['grid_code', 'crop'],
      properties: {
        grid_code: {
          type: 'string',
          description: 'Grid code in format XX-00 (two uppercase letters, hyphen, two digits)'
        },
        crop: {
          type: 'string',
          description: 'Crop type (e.g., tomato, potato, grape)'
        }
      }
    },
    execute: (args) => checkAdvisories(args.grid_code, args.crop)
  },
  
  submit_anonymous_signal: {
    name: 'submit_anonymous_signal',
    description: 'Submits an anonymous disease outbreak signal. Strictly whitelist-only - rejects unknown fields and PII.',
    effect: 'irreversible',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['grid_code', 'crop', 'condition'],
      properties: {
        grid_code: {
          type: 'string',
          description: 'Grid code in format XX-00 (two uppercase letters, hyphen, two digits)'
        },
        crop: {
          type: 'string',
          description: 'Crop type from allowed enum'
        },
        condition: {
          type: 'string',
          description: 'Disease condition from allowed enum'
        },
        severity_band: {
          type: 'string',
          description: 'Severity level: low, medium, high, or critical'
        }
      }
    },
    execute: (args) => {
      const validation = validateAnonymousSignal(args);
      if (!validation.valid) {
        return { ok: false, reason: validation.reason };
      }
      
      const signalId = generateSignalId(args.grid_code, args.condition, Date.now());
      
      return {
        ok: true,
        signal_id: signalId,
        grid_code: args.grid_code,
        crop: args.crop.toLowerCase(),
        condition: args.condition.toLowerCase(),
        severity_band: args.severity_band?.toLowerCase() || 'medium',
        recorded_at: new Date().toISOString()
      };
    }
  }
};

function registerActions(actionsRegistry) {
  actionsRegistry.register(actions.get_outbreak_state);
  actionsRegistry.register(actions.check_advisories);
  actionsRegistry.register(actions.submit_anonymous_signal);
}

export { registerActions, actions };
