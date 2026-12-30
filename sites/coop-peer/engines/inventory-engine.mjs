// Deterministic inventory engine for Co-op Peer.
// All currency calculations use integer paise math via Math.round(a * b).
// No external dependencies - pure ES module.

import { TREATMENT_IDS, isValidTreatmentId, getTreatmentInfo } from './treatment-ids.mjs';

// Inventory stock levels per treatment (in packs)
// Each pack covers ~1 hectare of treatment
const INVENTORY_STOCK = {
  // Fungal treatments
  apple_scab: { packs: 50, pricePerPack: 45000 }, // ₹450.00 in paise
  apple_black_rot: { packs: 35, pricePerPack: 52000 },
  cedar_apple_rust: { packs: 40, pricePerPack: 48000 },
  cherry_powdery_mildew: { packs: 60, pricePerPack: 38000 },
  corn_gray_leaf_spot: { packs: 80, pricePerPack: 42000 },
  corn_common_rust: { packs: 75, pricePerPack: 40000 },
  corn_northern_leaf_blight: { packs: 70, pricePerPack: 44000 },
  grape_black_rot: { packs: 45, pricePerPack: 55000 },
  grape_esca: { packs: 30, pricePerPack: 62000 },
  grape_isariopsis_leaf_spot: { packs: 25, pricePerPack: 58000 },
  peach_bacterial_spot: { packs: 55, pricePerPack: 47000 },
  pepper_bacterial_spot: { packs: 50, pricePerPack: 46000 },
  potato_early_blight: { packs: 90, pricePerPack: 35000 },
  potato_late_blight: { packs: 85, pricePerPack: 37000 },
  squash_powdery_mildew: { packs: 40, pricePerPack: 39000 },
  strawberry_leaf_scorch: { packs: 30, pricePerPack: 51000 },
  tomato_bacterial_spot: { packs: 65, pricePerPack: 43000 },
  tomato_early_blight: { packs: 100, pricePerPack: 32000 },
  tomato_late_blight: { packs: 95, pricePerPack: 34000 },
  tomato_leaf_mold: { packs: 60, pricePerPack: 41000 },
  tomato_septoria_leaf_spot: { packs: 70, pricePerPack: 36000 },
  tomato_spider_mites: { packs: 45, pricePerPack: 53000 },
  tomato_target_spot: { packs: 55, pricePerPack: 45000 }
};

// In-memory holds store (would be persisted in production)
const holdsStore = new Map();

/**
 * Check stock availability for a treatment.
 * @param {string} treatmentId - The treatment ID to check
 * @param {number} requestedPacks - Number of packs requested
 * @returns {Object} Stock availability info
 */
export function checkStock(treatmentId, requestedPacks = 1) {
  // Validate treatment ID exists
  if (!isValidTreatmentId(treatmentId)) {
    return {
      ok: false,
      reason: `Unknown treatment ID: ${treatmentId}`
    };
  }

  const treatmentInfo = getTreatmentInfo(treatmentId);
  const requested = Number.isFinite(requestedPacks) && requestedPacks > 0 ? requestedPacks : 1;
  const zeroTotal = calculateTotal(0, 0);
  
  // Non-sprayable treatments (healthy, viral, citrus greening)
  if (!treatmentInfo.sprayable) {
    return {
      ok: true,
      treatment_id: treatmentId,
      available: false,
      sprayable: false,
      packs: 0,
      available_packs: 0,
      requested_packs: requested,
      pricePerPack: 0,
      unit_price_paise: 0,
      unit_price_formatted: zeroTotal.formatted,
      total_paise: 0,
      total_formatted: zeroTotal.formatted,
      currency: 'INR',
      advisory: treatmentInfo.advisory || 'No chemical treatment available'
    };
  }

  const stock = INVENTORY_STOCK[treatmentId];
  if (!stock) {
    // Sprayable treatment but no inventory entry
    return {
      ok: true,
      treatment_id: treatmentId,
      available: false,
      sprayable: true,
      packs: 0,
      available_packs: 0,
      requested_packs: requested,
      pricePerPack: 0,
      unit_price_paise: 0,
      unit_price_formatted: zeroTotal.formatted,
      total_paise: 0,
      total_formatted: zeroTotal.formatted,
      currency: 'INR',
      advisory: 'Treatment known but not currently stocked'
    };
  }

  const available = stock.packs >= requested;
  // Total is always for the REQUESTED pack count, never the full available stock.
  const total = calculateTotal(requested, stock.pricePerPack);
  const unitPrice = calculateTotal(1, stock.pricePerPack);
  
  return {
    ok: true,
    treatment_id: treatmentId,
    available,
    sprayable: true,
    packs: stock.packs,
    available_packs: stock.packs,
    requested_packs: requested,
    pricePerPack: stock.pricePerPack,
    unit_price_paise: stock.pricePerPack,
    unit_price_formatted: unitPrice.formatted,
    currency: 'INR',
    total_paise: total.totalPaise,
    total_formatted: total.formatted,
    shortage: available ? 0 : requested - stock.packs
  };
}

/**
 * Calculate total price using integer paise math.
 * Uses Math.round(a * b) to avoid floating-point errors.
 * @param {number} packs - Number of packs
 * @param {number} pricePerPack - Price per pack in paise
 * @returns {Object} Total price info
 */
export function calculateTotal(packs, pricePerPack) {
  // Integer paise math: Math.round avoids floating-point errors
  const totalPaise = Math.round(packs * pricePerPack);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  
  return {
    packs,
    pricePerPack,
    pricePerPackRupees: (pricePerPack / 100).toFixed(2),
    totalPaise,
    totalRupees: rupees,
    totalPaiseRemainder: paise,
    formatted: `₹${rupees}.${paise.toString().padStart(2, '0')}`
  };
}

/**
 * Generate a deterministic hold code.
 * Format: COOP-XXXX-XXXX where X is alphanumeric.
 * @param {string} treatmentId - The treatment ID
 * @param {number} packs - Number of packs
 * @param {number} timestamp - Unix timestamp in milliseconds
 * @returns {string} Deterministic hold code
 */
export function generateHoldCode(treatmentId, packs, timestamp) {
  // Create deterministic seed from inputs
  const seed = `${treatmentId}-${packs}-${timestamp}`;
  
  // Simple hash function for deterministic alphanumeric code
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    const char = seed.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  
  // Convert to positive number and generate alphanumeric code
  const positiveHash = Math.abs(hash);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  
  // Generate 8-character code
  let code = '';
  let remaining = positiveHash;
  for (let i = 0; i < 8; i++) {
    code += chars[remaining % chars.length];
    remaining = Math.floor(remaining / chars.length);
  }
  
  return `COOP-${code.slice(0, 4)}-${code.slice(4, 8)}`;
}

/**
 * Validate a reservation request.
 * @param {Object} args - Reservation arguments
 * @returns {Object} Validation result
 */
export function validateReservationRequest(args) {
  const errors = [];
  
  if (!args.treatment_id) {
    errors.push('treatment_id is required');
  } else if (!isValidTreatmentId(args.treatment_id)) {
    errors.push(`Unknown treatment_id: ${args.treatment_id}`);
  }
  
  if (typeof args.packs !== 'number' || args.packs < 1) {
    errors.push('packs must be a positive number');
  }
  
  if (args.packs > 100) {
    errors.push('packs cannot exceed 100 per reservation');
  }
  
  if (args.farmer_name !== undefined) {
    errors.push('farmer_name is not accepted; use an anonymous pickup_token');
  }
  
  const pickupToken = typeof args.pickup_token === 'string'
    ? args.pickup_token.trim()
    : (typeof args.anonymous_ref === 'string' ? args.anonymous_ref.trim() : '');
  
  if (!pickupToken) {
    errors.push('pickup_token or anonymous_ref is required');
  } else if (pickupToken.length < 4 || pickupToken.length > 64) {
    errors.push('pickup_token must be 4-64 characters');
  }
  
  if (!args.pickup_location || args.pickup_location.trim().length === 0) {
    errors.push('pickup_location is required');
  }
  
  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Create a reservation hold.
 * @param {string} treatmentId - The treatment ID
 * @param {number} packs - Number of packs to reserve
 * @param {string} pickupToken - Anonymous pickup token (not PII)
 * @param {string} pickupLocation - Pickup location code
 * @param {number} timestamp - Unix timestamp in milliseconds
 * @returns {Object} Reservation result
 */
export function createReservation(treatmentId, packs, pickupToken, pickupLocation, timestamp = Date.now()) {
  // Validate
  const validation = validateReservationRequest({
    treatment_id: treatmentId,
    packs,
    pickup_token: pickupToken,
    pickup_location: pickupLocation
  });
  
  if (!validation.valid) {
    return {
      ok: false,
      reason: validation.errors.join('; ')
    };
  }
  
  // Check stock
  const stockCheck = checkStock(treatmentId, packs);
  if (!stockCheck.ok) {
    return stockCheck;
  }
  
  if (!stockCheck.available) {
    return {
      ok: false,
      reason: stockCheck.shortage > 0 
        ? `Insufficient stock. Need ${packs} packs, have ${stockCheck.packs}. Shortage: ${stockCheck.shortage} packs.`
        : 'Treatment not available for reservation'
    };
  }
  
  // Check if sprayable
  if (!stockCheck.sprayable) {
    return {
      ok: false,
      reason: stockCheck.advisory,
      sprayable: false
    };
  }
  
  // Generate hold code
  const holdCode = generateHoldCode(treatmentId, packs, timestamp);
  
  // Calculate total
  const total = calculateTotal(packs, stockCheck.pricePerPack);
  
  // Store the hold (in production, this would persist)
  const hold = {
    hold_code: holdCode,
    treatment_id: treatmentId,
    packs,
    anonymous_ref: pickupToken.trim(),
    pickup_token: pickupToken.trim(),
    pickup_location: pickupLocation,
    total_paise: total.totalPaise,
    total_formatted: total.formatted,
    created_at: new Date(timestamp).toISOString(),
    status: 'active'
  };
  
  holdsStore.set(holdCode, hold);
  
  // Update inventory (in production, this would be atomic)
  INVENTORY_STOCK[treatmentId].packs -= packs;
  
  return {
    ok: true,
    hold_code: holdCode,
    treatment_id: treatmentId,
    packs,
    anonymous_ref: pickupToken.trim(),
    price: total,
    total_paise: total.totalPaise,
    total_formatted: total.formatted,
    pickup_location: pickupLocation,
    status: 'reserved',
    expires_in_hours: 24,
    message: `Reservation confirmed. Bring this hold code to the co-op: ${holdCode}`
  };
}

/**
 * Get current co-op state.
 * @returns {Object} Co-op state info
 */
export function getCoopState() {
  return {
    today: new Date().toISOString().split('T')[0],
    version: 1,
    pickup_locations: ['MAIN', 'NORTH', 'SOUTH', 'EAST', 'WEST'],
    currency: 'INR',
    total_treatments_stocked: Object.keys(INVENTORY_STOCK).length,
    reservation_hold_hours: 24
  };
}

/**
 * Get all stocked treatment IDs.
 * @returns {string[]} Array of treatment IDs with stock
 */
export function getStockedTreatmentIds() {
  return Object.keys(INVENTORY_STOCK);
}
