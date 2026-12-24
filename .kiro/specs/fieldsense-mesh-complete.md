# FieldSense Mesh Complete Implementation Spec

## Overview

Complete the 4-origin FieldSense Mesh for the Open Agentic Web Challenge: zero-cloud-cost multimodal public infrastructure for agricultural extension. Each origin runs untouched OAW runtime with deterministic ES modules, passes 22/22 conformance checks, and respects strict privacy boundaries.

---

## Requirements

### R1: Origin 3 - Co-op Peer (`sites/coop-peer` @ `http://127.0.0.2:4103`)

**Purpose:** Local agri co-op inventory, pricing, and consent-gated pickup reservations.

**R1.1 Static Site Structure**
- Copy `runtime/` directory from `sites/agronomy-peer/runtime/` (untouched, identical to official OAW runtime)
- Create `coop_peer.hocon` with front agent `coop_assistant`
- Create `agent-manifest.json` with `allowed_peers: []` (inbound-only, no outbound peer calls)
- Create `_headers` with `Access-Control-Allow-Origin: *`
- Create `bridge/action-bridge.html` and `bridge/bridge-actions.js` with `callerOrigins` gated to Hub only

**R1.2 Deterministic Inventory Engine (`inventory-engine.mjs`)**
Pure ES module, zero dependencies, tested with `node --test`:

```javascript
// Required exports:
export function checkStock(condition, treatmentType) // Returns { available: boolean, packs: number, pricePerPack: number, currency: "INR" }
export function calculateTotal(packs, pricePerPack) // Integer paise math, no floating drift
export function generateHoldCode(condition, packs, timestamp) // Deterministic alphanumeric code
export function validateReservationRequest(args) // Returns { valid: boolean, reason?: string }
```

**Integer Currency Math Requirements:**
- All prices in integer paise (1 INR = 100 paise)
- `calculateTotal()` must use `Math.round(a * b)` for multiplication
- No floating-point drift in any calculation

**R1.3 Website Actions (synchronous registration)**

| Action | Effect | Consent | Description |
|--------|--------|---------|-------------|
| `get_coop_state` | read | No | Returns `{ today, version, currency, pack_sizes }` |
| `check_stock` | read | No | Returns `{ condition, treatment_type, available, packs, price_per_pack, total_paise }` |
| `reserve_pickup` | write | **Yes (browser dialog)** | Requires `{ condition, treatment_type, packs }`. Browser shows native confirmation dialog before execution. Returns `{ hold_code, pickup_expiry, packs_reserved }` |

**R1.4 Consent Gate for `reserve_pickup`**

Uses OAW runtime's native consent enforcement:
- Set `effect: "write"` in action definition
- Runtime automatically shows `reviewActions()` browser dialog
- User must click "Confirm actions" before `execute()` runs
- No `user_confirmed` boolean in inputSchema - browser dialog IS the consent gate

On success:
- Generate deterministic hold code from `(condition, packs, timestamp)`
- Set `pickup_expiry` to end of next business day
- Return `{ ok: true, hold_code, pickup_expiry, packs_reserved }`

---

### R1.5 Canonical Treatment ID Contract (Cross-Peer)

**Shared `treatment_id` slugs between Agronomy and Co-op peers:**

```javascript
// In sites/agronomy-peer/engines/treatment-ids.mjs
// In sites/coop-peer/engines/treatment-ids.mjs (identical copy)

export const TREATMENT_IDS = {
  // Sprayable treatments (available in co-op inventory)
  'tomato_late_blight': { sprayable: true, category: 'fungicide' },
  'tomato_early_blight': { sprayable: true, category: 'fungicide' },
  'potato_late_blight': { sprayable: true, category: 'fungicide' },
  'apple_scab': { sprayable: true, category: 'fungicide' },
  'apple_rust': { sprayable: true, category: 'fungicide' },
  'grape_black_rot': { sprayable: true, category: 'fungicide' },
  'corn_rust': { sprayable: true, category: 'fungicide' },
  // ... all sprayable conditions
  
  // Viral/non-sprayable (zero-purchase guidance)
  'viral_nospray': { sprayable: false, advisory: 'Roguing and vector control only' },
  'mosaic_virus': { sprayable: false, advisory: 'No chemical treatment - remove infected plants' },
  'yellow_leaf_curl': { sprayable: false, advisory: 'No chemical treatment - control whitefly vectors' },
  
  // Healthy (no treatment)
  'healthy': { sprayable: false, advisory: 'No treatment needed' }
};

export function getTreatmentId(crop, condition) {
  // Normalize to treatment_id slug
  const key = `${crop.toLowerCase()}_${condition.toLowerCase()}`;
  return TREATMENT_IDS[key] || TREATMENT_IDS[condition.toLowerCase()] || null;
}
```

**Cross-peer contract test:**

```javascript
// In test.js (both peers)
import { TREATMENT_IDS } from './engines/treatment-ids.mjs';

test('every non-healthy sprayable treatment_id exists in co-op inventory', () => {
  for (const [id, info] of Object.entries(TREATMENT_IDS)) {
    if (info sprayable && id !== 'healthy') {
      // Assert co-op has stock entry for this treatment_id
      const stock = checkStock(id, 'pesticide');
      assert.ok(stock.available !== undefined, `Co-op missing inventory for: ${id}`);
    }
  }
});

test('viral/healthy IDs return zero-purchase guidance', () => {
  for (const [id, info] of Object.entries(TREATMENT_IDS)) {
    if (!info.sprayable) {
      assert.ok(info.advisory, `Non-sprayable ${id} must have advisory`);
    }
  }
});
```

---

### R2: Origin 4 - Outbreak Peer (`sites/outbreak-peer` @ `http://127.0.0.3:4104`)

**Purpose:** Regional blight alerts, farmer relief eligibility, and consent-gated anonymous outbreak signals.

**R2.1 Static Site Structure**
- Same as R1.1 but with `outbreak_peer.hocon`, `outbreak_assistant`, `outbreak_peer.network.json`

**R2.2 Deterministic Advisory Engine (`advisory-engine.mjs`)**
Pure ES module, zero dependencies, tested with `node --test`:

```javascript
// Required exports:
export function checkAdvisories(gridCode, crop) // Returns { alerts: [...], relief_programs: [...] }
export function validateAnonymousSignal(payload) // Returns { valid: boolean, violations: string[] }
export function generateSignalId(gridCode, condition, timestamp) // Deterministic ID
```

**R2.3 Website Actions (synchronous registration)**

| Action | Effect | Consent | Description |
|--------|--------|---------|-------------|
| `get_outbreak_state` | read | No | Returns `{ today, version, supported_grids, active_alerts }` |
| `check_advisories` | read | No | Returns `{ grid_code, crop, alerts: [...], relief_programs: [...] }` with policy citation IDs |
| `submit_anonymous_signal` | write | **Yes (browser dialog)** | Accepts ONLY `{ grid_code, crop, condition, severity_band }`. Whitelist-only schema rejects unknown keys and PII patterns. Browser shows native confirmation dialog. |

**R2.4 Whitelist-Only PII Guard for `submit_anonymous_signal`**

Uses OAW runtime's native consent enforcement (`effect: "write"`) PLUS strict schema validation.

**CRITICAL: Whitelist-only schema with no free-text fields:**

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["grid_code", "crop", "condition", "severity_band"],
  "properties": {
    "grid_code": { 
      "type": "string", 
      "pattern": "^[A-Z]{2}-\\d{2}$",
      "description": "Coarse grid code (state-district, NOT GPS)"
    },
    "crop": { 
      "type": "string", 
      "enum": ["Tomato", "Potato", "Apple", "Corn", "Grape", "Pepper", "Strawberry", "Soybean", "Squash", "Raspberry", "Blueberry", "Peach", "Orange", "Cherry", "Unknown"]
    },
    "condition": { 
      "type": "string",
      "maxLength": 100
    },
    "severity_band": { 
      "type": "string", 
      "enum": ["none", "low", "medium", "high"]
    }
  }
}
```

**Validation in `execute()`:**
- Reject unknown keys via `additionalProperties: false`
- Reject PII patterns (phone, email, GPS, image data) in any string value
- Enforce `grid_code` format `^[A-Z]{2}-\d{2}$` (coarse grid only)
- Validate crop against enum
- No farmer names, phone numbers, exact GPS, or image data accepted

---

### R3: Upgrade Origin 2 - Agronomy Peer

**R3.1 PlantVillage Condition Normalization Map**

Create `condition-normalization.mjs` that maps all 38 PlantVillage class names plus common aliases to canonical condition IDs:

```javascript
export const CONDITION_MAP = {
  // PlantVillage exact names (from config.json id2label)
  "Apple Scab": { crop: "Apple", condition: "scab", treatment_id: "apple_scab" },
  "Apple with Black Rot": { crop: "Apple", condition: "black_rot", treatment_id: "apple_black_rot" },
  "Cedar Apple Rust": { crop: "Apple", condition: "rust", treatment_id: "apple_rust" },
  "Healthy Apple": { crop: "Apple", condition: "healthy", treatment_id: null },
  // ... all 38 classes
  "Tomato with Late Blight": { crop: "Tomato", condition: "late_blight", treatment_id: "tomato_late_blight" },
  "Tomato Mosaic Virus": { crop: "Tomato", condition: "mosaic_virus", treatment_id: "viral_nospray" },
  "Healthy Tomato Plant": { crop: "Tomato", condition: "healthy", treatment_id: null },
  // Common aliases
  "late blight": { crop: "unknown", condition: "late_blight", treatment_id: "late_blight" },
  "healthy": { crop: "unknown", condition: "healthy", treatment_id: null },
  // ...
};

export function normalizeCondition(label) {
  return CONDITION_MAP[label] || CONDITION_MAP[label.toLowerCase()] || null;
}
```

**R3.2 Expanded Dosage Engine (`dosage-engine.mjs`)**

Upgrade from hardcoded table to computed schedules with:
- Treatment schedules from `{ crop, condition, severity_band, acreage, crop_stage }`
- Mandatory pre-harvest interval (PHI) days from official extension data
- PPE warnings (gloves, mask, full body suit) per treatment
- Viral non-spray advisories: `mosaic_virus`, `yellow_leaf_curl` → `{ spray: false, advisory: "Roguing and vector control only" }`
- Verifiable public extension citation IDs (e.g., `"ICAR-CIPHET-2024-001"`)

**R3.3 Property-Based Test Cases**
- Negative/zero acreage: return `{ ok: false, reason: "Acreage must be positive" }`
- Viral conditions: assert `dosage.total_liters === 0` and `dosage.advisory !== null`
- Integer math: assert all prices in integer paise

---

### R4: Upgrade Origin 1 - Hub

**R4.1 Multi-Peer Network Configuration**

Update `fieldsense_hub.hocon` to connect all 3 peers:

```hocon
"link_labels": {
  "http://127.0.0.1:4102/agronomy_peer": "Agronomy Peer",
  "http://127.0.0.2:4103/coop_peer": "Co-op Peer",
  "http://127.0.0.3:4104/outbreak_peer": "Outbreak Desk"
}
```

Update `agent-manifest.json`:
```json
"allowed_peers": [
  "http://127.0.0.1:4102",
  "http://127.0.0.2:4103",
  "http://127.0.0.3:4104"
]
```

**R4.2 Sample Button Wiring**

All 5 sample images in `script.js`:
```javascript
const SAMPLE_PATHS = {
  tomato_healthy: './assets/samples/tomato_healthy.jpg',
  tomato_early_blight: './assets/samples/tomato_early_blight.jpg',
  potato_late_blight: './assets/samples/potato_late_blight.jpg',
  apple_cedar_rust: './assets/samples/apple_cedar_rust.jpg',
  tomato_mosaic_virus: './assets/samples/tomato_mosaic_virus.jpg',
  uploaded: null // User file upload
};
```

**R4.3 Product UI Requirements**

**Diagnosis Panel:**
- Local leaf preview (canvas)
- Top-3 confidence bars with labels
- `inference_ms` badge
- Model source: `onnx-wasm-local`

**Origin Hop & Privacy Monitor:**
- Live display of cross-origin call chain: `Hub → Agronomy → Co-op → Outbreak`
- Bytes sent per origin (JSON payload size)
- Privacy badges:
  - `0 Image Bytes Uploaded` (green checkmark)
  - `0 Private Identity Fields Sent` (green checkmark)

**Human Consent Cards:**
Before `reserve_pickup`:
```
📦 Reserve Pickup at Co-op?
Fields to send: { condition, treatment_type, packs }
No personal data included.
[Confirm] [Cancel]
```

Before `submit_anonymous_signal`:
```
🏥 Report Anonymous Outbreak Signal?
Fields to send: { grid_code, crop, condition, severity_band }
Your identity and exact location are NOT shared.
[Confirm] [Cancel]
```

**R4.4 Dual Execution Mode**

**CRITICAL: Keep `runtime/` 100% unmodified across all 4 origins.**

**Zero-Key Instant Judge Mode (in `sites/hub/script.js` ONLY):**
- Implemented purely in UI layer, no runtime modifications
- Real local ONNX inference via existing `website_diagnose_leaf` action
- Real cross-origin deterministic peer calls via actual OAW bridges
- Triggered by special query parameter `?demo=true` or "Try Demo Mode" button
- Shows pre-scripted mock LLM responses while executing real tool calls
- Judges can verify 0 image uploads + real peer bridge calls in one click

```javascript
// In script.js - Zero-Key Demo Mode implementation
async function runDemoMode() {
  // 1. Real ONNX inference (no API key needed)
  const diagnosis = await window.App.page.diagnoseLeaf(canvas, 'demo_sample');
  
  // 2. Real cross-origin bridge calls (no API key needed)
  const agronomyResult = await fetch('http://127.0.0.1:4102/agronomy_peer', {
    method: 'POST',
    body: JSON.stringify({ condition: diagnosis.condition, area_ha: 1.5 })
  });
  
  // 3. Show results in UI (mock LLM text, real tool data)
  renderDemoResults({ diagnosis, agronomyResult });
}
```

**Live Otari BYOK Mode (runtime already handles EU/Global routing):**
- The `otari-connect.js` in official runtime already auto-routes EU keys:
  - `otk_v1_eu_*` keys → `https://eu.api.otari.ai/api/v1` (EU_ROUTER)
  - Other keys → `https://api.otari.ai/api/v1` (ROUTER)
- No code changes needed - just configure `llm_router.base_url` in `agent-manifest.json`
- Default model: `alibaba/qwen3.8-flash` (set in `llm_config.model_name`)

---

### R5: Polish `packages/oaw-local-ml-action/`

**R5.1 Relative Path Resolution**

Replace hardcoded paths with `document.baseURI` resolution:

```javascript
function resolveBaseUrl(override) {
  if (override) return override;
  const base = document.baseURI || window.location.origin;
  return base.endsWith('/') ? base.slice(0, -1) : base;
}

// Usage:
ort.env.wasm.wasmPaths = `${resolveBaseUrl(config.modelBaseUrl)}/vendor/ort/`;
```

**R5.2 Exclude Source Maps from Sync**

Update `scripts/sync-packages.mjs`:
```javascript
const ortFiles = [
  'ort.wasm.min.mjs',
  // 'ort.wasm.min.mjs.map', // EXCLUDED
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm'
];
```

**R5.3 TypeScript Definitions (`index.d.ts`)**

```typescript
export interface LocalMlActionConfig {
  modelPath?: string;
  configPath?: string;
  preprocessorPath?: string;
  modelBaseUrl?: string;
  wasmBaseUrl?: string;
  inputSize?: number;
}

export interface DiagnosisResult {
  crop: string;
  condition: string;
  confidence: number;
  severity_band: 'none' | 'low' | 'medium' | 'high';
  top_k: Array<{ condition: string; probability: number }>;
  inference_ms: number;
  model_source: string;
  image_bytes_uploaded: 0;
}

export function createLocalMlAction(config?: LocalMlActionConfig): Promise<{
  name: string;
  description: string;
  effect: 'read';
  inputSchema: object;
  execute: (args: { sample_id?: string }, context?: { imageData?: any }) => Promise<DiagnosisResult>;
}>;

export function postprocessOutput(output: Float32Array, labels: Record<string, string>, topK?: number): {
  predictedClass: string;
  confidence: number;
  topK: Array<{ condition: string; probability: number }>;
};

export function preprocessImage(input: HTMLCanvasElement | ImageBitmap | ImageData, targetSize?: number, mean?: number[], std?: number[]): Float32Array;
```

**R5.4 README.md Quickstart**

```markdown
# OAW Local ML Action

Wrap any ONNX vision model as a zero-upload `website_*` action for the Open Agentic Web.

## Quickstart (15 lines)

```javascript
import { createLocalMlAction } from './vendor/oaw-local-ml-action/index.js';

const diagnoseAction = await createLocalMlAction({
  modelPath: './models/my-model.onnx',
  configPath: './models/config.json',
  preprocessorPath: './models/preprocessor.json'
});

// Register in your site-actions.js:
actions.register(diagnoseAction);

// The action is now callable as website_diagnose_leaf
```

## Features
- Zero image uploads (all inference local)
- Self-hosted WASM (no CDN)
- Single-threaded (no COOP/COEP headers)
- Lazy model loading
- TypeScript definitions included
```

---

### R6: Deployment Automation

**R6.1 Multi-Origin Dev Server (`scripts/dev-servers.mjs`)**

Serve all 4 origins on distinct loopback hostnames:

```javascript
const ORIGINS = [
  { dir: 'sites/hub', host: 'localhost', port: 4101 },
  { dir: 'sites/agronomy-peer', host: '127.0.0.1', port: 4102 },
  { dir: 'sites/coop-peer', host: '127.0.0.2', port: 4103 },
  { dir: 'sites/outbreak-peer', host: '127.0.0.3', port: 4104 }
];
```

**R6.2 Origin Configuration Script (`scripts/configure-origins.mjs`)**

Single command to switch between local and production URLs:

```bash
# Local development
node scripts/configure-origins.mjs --env local

# Production deployment
node scripts/configure-origins.mjs --env production --hub https://hub.fieldsense.mesh \
  --agronomy https://agronomy.fieldsense.mesh \
  --coop https://coop.fieldsense.mesh \
  --outbreak https://outbreak.fieldsense.mesh
```

Updates all:
- `*.hocon` link_labels
- `agent-manifest.json` allowed_peers
- `bridge-actions.js` callerOrigins
- `links.json`
- Rebuilds all networks via `build_network.mjs`

**R6.3 Full Verification Gate (`scripts/verify-all.mjs --conformance`)**

Run all checks:
1. `node --test` on all test suites:
   - `packages/oaw-local-ml-action/test.js`
   - `sites/agronomy-peer/test.js`
   - `sites/coop-peer/test.js` (new)
   - `sites/outbreak-peer/test.js` (new)
   - Property-based edge cases for negative/zero acreage, viral non-spray, integer currency, PII rejection

2. `check_site.mjs` on all 4 origins

3. `check_partner.mjs` on all 3 peer bridges:
   - Hub → Agronomy
   - Hub → Co-op
   - Hub → Outbreak

4. Fail on any error OR warning

---

## Design

### D1: Directory Structure

```
agentic_browser/
├── packages/
│   └── oaw-local-ml-action/
│       ├── index.js
│       ├── index.d.ts
│       ├── test.js
│       └── README.md
├── sites/
│   ├── hub/
│   │   ├── vendor/ort/           # Self-hosted ONNX runtime
│   │   ├── vendor/oaw-local-ml-action/
│   │   ├── models/
│   │   │   ├── leaf_model.onnx
│   │   │   ├── config.json
│   │   │   └── preprocessor_config.json
│   │   ├── assets/samples/
│   │   ├── bridge/bridge-actions.js
│   │   ├── site-actions.js
│   │   ├── fieldsense_hub.hocon
│   │   └── agent-manifest.json
│   ├── agronomy-peer/
│   │   ├── engines/
│   │   │   ├── dosage-engine.mjs
│   │   │   └── condition-normalization.mjs
│   │   ├── bridge/bridge-actions.js
│   │   ├── site-actions.js
│   │   ├── agronomy_peer.hocon
│   │   └── test.js
│   ├── coop-peer/               # NEW
│   │   ├── runtime/             # Copied from agronomy-peer
│   │   ├── engines/
│   │   │   └── inventory-engine.mjs
│   │   ├── bridge/
│   │   │   ├── action-bridge.html
│   │   │   └── bridge-actions.js
│   │   ├── site-actions.js
│   │   ├── coop_peer.hocon
│   │   ├── agent-manifest.json
│   │   ├── _headers
│   │   ├── index.html
│   │   └── test.js
│   └── outbreak-peer/           # NEW
│       ├── runtime/             # Copied from agronomy-peer
│       ├── engines/
│       │   └── advisory-engine.mjs
│       ├── bridge/
│       │   ├── action-bridge.html
│       │   └── bridge-actions.js
│       ├── site-actions.js
│       ├── outbreak_peer.hocon
│       ├── agent-manifest.json
│       ├── _headers
│       ├── index.html
│       └── test.js
├── scripts/
│   ├── dev-servers.mjs          # Updated for 4 origins
│   ├── configure-origins.mjs    # NEW
│   ├── sync-packages.mjs
│   └── verify-all.mjs
└── .kiro/
    └── steering/oaw-fieldsense.md
```

### D2: Cross-Origin Call Flow

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Hub (localhost:4101)                        │
│  ┌─────────────┐    ┌──────────────────┐    ┌──────────────────┐   │
│  │ Leaf Photo  │───▶│ ONNX Inference   │───▶│ Diagnosis Result │   │
│  │ (local)     │    │ (WASM, 0 upload) │    │ {crop,condition} │   │
│  └─────────────┘    └──────────────────┘    └────────┬─────────┘   │
│                                                       │              │
│  Privacy Monitor: 0 Image Bytes | 0 PII Fields       │              │
└───────────────────────────────────────────────────────┼──────────────┘
                                                        │
                    ┌───────────────────────────────────┼───────────────────────────────────┐
                    │                                   │                                   │
                    ▼                                   ▼                                   ▼
┌─────────────────────────────┐   ┌─────────────────────────────┐   ┌─────────────────────────────┐
│   Agronomy Peer (127.0.0.1) │   │    Co-op Peer (127.0.0.2)   │   │  Outbreak Peer (127.0.0.3)  │
│                             │   │                             │   │                             │
│  Input: {condition, area}   │   │  Input: {condition, packs}  │   │  Input: {grid, crop, cond}  │
│  Output: {dosage, phi, ppe} │   │  Output: {price, hold_code} │   │  Output: {alerts, relief}   │
│                             │   │                             │   │                             │
│  Bytes: ~150 JSON           │   │  Bytes: ~120 JSON           │   │  Bytes: ~100 JSON           │
│  Consent: No                │   │  Consent: Yes (reserve)     │   │  Consent: Yes (signal)      │
└─────────────────────────────┘   └─────────────────────────────┘   └─────────────────────────────┘
```

### D3: Consent Gate Pattern (OAW Native)

**CRITICAL: Never rely on LLM-supplied `user_confirmed: true` boolean alone.**

The OAW runtime provides native consent enforcement via `action-transport.js`:
- Actions with `effect: "write"` or `effect: "irreversible"` trigger `reviewActions()` dialog
- The browser shows a modal with action name, description, origin, and arguments
- User must click "Confirm actions" button - no LLM boolean can bypass this
- The `confirmsInWindow: true` option allows actions to show custom confirmation UI

**Correct pattern for `reserve_pickup`:**

```javascript
// In bridge-actions.js
static reservePickupAction() {
  return {
    name: "reserve_pickup",
    effect: "write",  // Triggers browser-side reviewActions() dialog
    availability: "bridge",
    callerOrigins: ["http://localhost:4101"],
    // NO user_confirmed in inputSchema - browser dialog is the consent gate
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["condition", "treatment_type", "packs"],
      properties: {
        condition: { type: "string", description: "Disease condition from diagnosis" },
        treatment_type: { type: "string", enum: ["pesticide", "organic"] },
        packs: { type: "integer", minimum: 1, maximum: 100 }
      }
    },
    execute: (args, context) => {
      // Runtime already enforced user consent via reviewActions() dialog
      // Proceed with reservation
      const holdCode = generateHoldCode(args.condition, args.packs, Date.now());
      return {
        ok: true,
        hold_code: holdCode,
        pickup_expiry: getPickupExpiry(),
        packs_reserved: args.packs,
        treatment_type: args.treatment_type
      };
    }
  };
}
```

**How it works:**
1. Agent calls `reserve_pickup` with `{ condition, treatment_type, packs }`
2. Runtime intercepts all `effect: "write"` actions
3. Browser shows native dialog: "Reserve Pickup at Co-op? Arguments: {...}"
4. User clicks "Confirm actions" or "Cancel"
5. Only after confirmation does `execute()` run

**No `user_confirmed` field needed - the browser dialog IS the consent gate.**

### D4: Whitelist-Only PII Guard (Strict Schema Validation)

**CRITICAL: No free-text fields. No unknown keys. Strict whitelist enforcement.**

```javascript
// Valid payload schema - ONLY these fields allowed
const SIGNAL_SCHEMA = {
  type: "object",
  additionalProperties: false,  // REJECTS any unknown keys
  required: ["grid_code", "crop", "condition", "severity_band"],
  properties: {
    grid_code: { 
      type: "string", 
      pattern: "^[A-Z]{2}-\\d{2}$",  // e.g., "MH-14" (coarse grid only)
      description: "Coarse grid code (state-district level, NOT GPS)"
    },
    crop: { 
      type: "string", 
      enum: ["Tomato", "Potato", "Apple", "Corn", "Grape", "Pepper", "Strawberry", "Soybean", "Squash", "Raspberry", "Blueberry", "Peach", "Orange", "Cherry", "Unknown"],
      description: "Crop type from diagnosis"
    },
    condition: { 
      type: "string",
      maxLength: 100,  // Bounded length
      description: "Disease condition from diagnosis"
    },
    severity_band: { 
      type: "string", 
      enum: ["none", "low", "medium", "high"],
      description: "Severity assessment"
    }
  }
};

// PII patterns to detect and reject in ANY string value
const PII_PATTERNS = [
  { name: "phone", pattern: /[\+]?[(]?[0-9]{3}[)]?[-\s\.]?[0-9]{3}[-\s\.]?[0-9]{4,6}/ },
  { name: "email", pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/ },
  { name: "gps_decimal", pattern: /-?\d{1,3}\.\d+,\s*-?\d{1,3}\.\d+/ },  // "lat, lng"
  { name: "gps_dms", pattern: /\d{1,3}°\d{1,2}['"]\d{1,2}/ },  // Degrees-minutes-seconds
  { name: "image_data", pattern: /^data:image\//i },  // Base64 image
  { name: "farmer_name", pattern: /(farmer|name|grower|owner)[\s_-]*(id|name)?\s*:/i }
];

function validateAnonymousSignal(payload) {
  const violations = [];
  
  // 1. Schema validation: reject unknown keys (additionalProperties: false)
  const allowedKeys = Object.keys(SIGNAL_SCHEMA.properties);
  for (const key of Object.keys(payload)) {
    if (!allowedKeys.includes(key)) {
      violations.push(`Unknown field rejected: "${key}" (whitelist-only schema)`);
    }
  }
  
  // 2. Pattern validation: detect PII in any string value
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value === 'string') {
      for (const { name, pattern } of PII_PATTERNS) {
        if (pattern.test(value)) {
          violations.push(`PII pattern "${name}" detected in field "${key}"`);
        }
      }
    }
  }
  
  // 3. Regex validation for grid_code format
  if (payload.grid_code && !/^[A-Z]{2}-\d{2}$/.test(payload.grid_code)) {
    violations.push(`grid_code must match format XX-NN (e.g., MH-14), got: "${payload.grid_code}"`);
  }
  
  // 4. Enum validation
  if (payload.crop && !SIGNAL_SCHEMA.properties.crop.enum.includes(payload.crop)) {
    violations.push(`Invalid crop: "${payload.crop}" (not in allowed enum)`);
  }
  if (payload.severity_band && !SIGNAL_SCHEMA.properties.severity_band.enum.includes(payload.severity_band)) {
    violations.push(`Invalid severity_band: "${payload.severity_band}" (not in allowed enum)`);
  }
  
  return { 
    valid: violations.length === 0, 
    violations,
    sanitized: violations.length === 0 ? {
      grid_code: payload.grid_code,
      crop: payload.crop,
      condition: payload.condition,
      severity_band: payload.severity_band
    } : null
  };
}
```

**Key principles:**
1. `additionalProperties: false` rejects ANY unknown key
2. No free-text fields - only enums and bounded strings
3. `grid_code` uses strict regex `^[A-Z]{2}-\d{2}$` (coarse state-district grid, NOT GPS)
4. PII patterns scanned in ALL string values
5. Image data, phone numbers, emails, GPS coordinates detected and rejected

---

## Tasks

### Phase 1: Core Infrastructure (Days 1-2)

- [ ] **T1.1** Create `sites/coop-peer/` directory structure
  - Copy `runtime/` from `sites/agronomy-peer/runtime/`
  - Create `_headers` with CORS
  - Create `bridge/action-bridge.html` and `bridge/bridge-actions.js`

- [ ] **T1.2** Create `sites/outbreak-peer/` directory structure
  - Copy `runtime/` from `sites/agronomy-peer/runtime/`
  - Create `_headers` with CORS
  - Create `bridge/action-bridge.html` and `bridge/bridge-actions.js`

- [ ] **T1.3** Update `scripts/dev-servers.mjs` for 4 origins

- [ ] **T1.4** Create `scripts/configure-origins.mjs` for environment switching

### Phase 2: Deterministic Engines (Days 2-3)

- [ ] **T2.1** Create `sites/agronomy-peer/engines/condition-normalization.mjs`
  - Map all 38 PlantVillage classes to canonical IDs
  - Add lowercase alias support
  - Write unit tests

- [ ] **T2.2** Upgrade `sites/agronomy-peer/engines/dosage-engine.mjs`
  - Add PHI, PPE, viral non-spray logic
  - Add extension citation IDs
  - Write property-based tests

- [ ] **T2.3** Create `sites/coop-peer/engines/inventory-engine.mjs`
  - Integer paise math
  - Pack-size rounding
  - Hold code generation
  - Write unit tests

- [ ] **T2.4** Create `sites/outbreak-peer/engines/advisory-engine.mjs`
  - Regional alert logic
  - Relief eligibility rules
  - Policy citation IDs
  - Write unit tests

### Phase 3: Website Actions (Days 3-4)

- [ ] **T3.1** Create `sites/coop-peer/site-actions.js`
  - `get_coop_state`, `check_stock`, `reserve_pickup`
  - Synchronous registration
  - Consent gate for reserve

- [ ] **T3.2** Create `sites/coop-peer/bridge/bridge-actions.js`
  - CallerOrigins gated to Hub
  - Consent gate pattern

- [ ] **T3.3** Create `sites/outbreak-peer/site-actions.js`
  - `get_outbreak_state`, `check_advisories`, `submit_anonymous_signal`
  - PII rejection schema

- [ ] **T3.4** Create `sites/outbreak-peer/bridge/bridge-actions.js`
  - PII validation in execute()

- [ ] **T3.5** Update `sites/agronomy-peer/site-actions.js` with normalization

### Phase 4: Network Configuration (Day 4)

- [ ] **T4.1** Create `sites/coop-peer/coop_peer.hocon`
- [ ] **T4.2** Create `sites/coop-peer/agent-manifest.json`
- [ ] **T4.3** Create `sites/outbreak-peer/outbreak_peer.hocon`
- [ ] **T4.4** Create `sites/outbreak-peer/agent-manifest.json`
- [ ] **T4.5** Update `sites/hub/fieldsense_hub.hocon` with all 3 peers
- [ ] **T4.6** Update `sites/hub/agent-manifest.json` with all 3 peers in allowed_peers
- [ ] **T4.7** Build all 4 networks via `build_network.mjs`

### Phase 5: Hub UI Polish (Days 4-5)

- [ ] **T5.1** Wire all 5 sample buttons in `sites/hub/script.js`
- [ ] **T5.2** Build Origin Hop & Privacy Monitor UI component
- [ ] **T5.3** Build Human Consent Card components
- [ ] **T5.4** Implement Zero-Key Demo Mode
- [ ] **T5.5** Implement Otari BYOK EU routing

### Phase 6: Package Polish (Day 5)

- [ ] **T6.1** Fix relative path resolution in `packages/oaw-local-ml-action/index.js`
- [ ] **T6.2** Exclude `.map` files from sync
- [ ] **T6.3** Create `packages/oaw-local-ml-action/index.d.ts`
- [ ] **T6.4** Write `packages/oaw-local-ml-action/README.md`

### Phase 7: Verification Gate (Day 5)

- [ ] **T7.1** Create `sites/coop-peer/test.js` with property-based tests
- [ ] **T7.2** Create `sites/outbreak-peer/test.js` with PII rejection tests
- [ ] **T7.3** Update `scripts/verify-all.mjs` for 4 origins
- [ ] **T7.4** Run full verification: 22/22 on all origins, all tests pass
- [ ] **T7.5** Document final architecture and deployment guide

---

## Acceptance Criteria

1. **Conformance:** All 4 origins pass 22/22 OAW conformance checks
2. **Tests:** All `node --test` suites pass including property-based edge cases
3. **Privacy:** Zero image bytes uploaded, zero PII fields in outbound calls
4. **Consent:** `reserve_pickup` and `submit_anonymous_signal` require explicit confirmation
5. **Determinism:** All engines produce identical outputs for identical inputs
6. **Integer Math:** All currency calculations in integer paise, no floating drift
7. **PII Rejection:** `submit_anonymous_signal` rejects any payload containing PII fields
8. **Documentation:** `packages/oaw-local-ml-action/README.md` with 15-line quickstart
9. **Deployment:** Single command to switch between local and production origins
