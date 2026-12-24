# Implementation Plan: FieldSense Mesh Phases 1-4

## Overview

Scaffold `sites/coop-peer` and `sites/outbreak-peer`, build deterministic engines with 38-class PlantVillage normalization, wire all 3 peers into the hub, and pass 22/22 conformance on all 4 origins.

---

## Phase 1: Core Infrastructure

- [ ] 1. Create `sites/coop-peer/` directory structure by copying `sites/agronomy-peer/runtime/` (untouched), creating `_headers`, `index.html`, `bridge/action-bridge.html`, and `bridge/bridge-actions.js` placeholder.
      Files: `sites/coop-peer/runtime/` (copy), `sites/coop-peer/_headers`, `sites/coop-peer/index.html`, `sites/coop-peer/bridge/action-bridge.html`, `sites/coop-peer/bridge/bridge-actions.js`
      Verify: `ls sites/coop-peer/` shows all files; dev server starts on 127.0.0.2:4103.

- [ ] 2. Create `sites/outbreak-peer/` directory structure by copying `sites/agronomy-peer/runtime/` (untouched), creating `_headers`, `index.html`, `bridge/action-bridge.html`, and `bridge/bridge-actions.js` placeholder.
      Files: `sites/outbreak-peer/runtime/` (copy), `sites/outbreak-peer/_headers`, `sites/outbreak-peer/index.html`, `sites/outbreak-peer/bridge/action-bridge.html`, `sites/outbreak-peer/bridge/bridge-actions.js`
      Verify: `ls sites/outbreak-peer/` shows all files; dev server starts on 127.0.0.3:4104.

- [ ] 3. Update `scripts/dev-servers.mjs` to serve all 4 origins on distinct hostnames (localhost:4101, 127.0.0.1:4102, 127.0.0.2:4103, 127.0.0.3:4104).
      Files: `scripts/dev-servers.mjs`
      Verify: `node scripts/dev-servers.mjs` starts 4 servers; curl each origin returns HTML.

- [ ] 4. Create `scripts/configure-origins.mjs` for environment switching (local vs production URLs).
      Files: `scripts/configure-origins.mjs`
      Verify: `node scripts/configure-origins.mjs --env local` runs without error; `--help` shows usage.

---

## Phase 2: Deterministic Engines

- [ ] 5. Create `sites/agronomy-peer/engines/treatment-ids.mjs` with canonical TREATMENT_IDS map covering all 38 PlantVillage classes plus viral/healthy entries. Each entry has `sprayable: boolean`, `category?: string`, `advisory?: string`.
      Files: `sites/agronomy-peer/engines/treatment-ids.mjs`, `sites/agronomy-peer/engines/test-treatment-ids.mjs`
      Verify: `node --test sites/agronomy-peer/engines/test-treatment-ids.mjs` passes.

- [ ] 6. Create `sites/agronomy-peer/engines/condition-normalization.mjs` mapping all 38 PlantVillage class names (from `sites/hub/models/config.json` id2label) to canonical `{crop, condition, treatment_id}`. Include lowercase alias support.
      Files: `sites/agronomy-peer/engines/condition-normalization.mjs`, `sites/agronomy-peer/engines/test-condition-normalization.mjs`
      Verify: `node --test sites/agronomy-peer/engines/test-condition-normalization.mjs` passes; test iterates all 38 id2label entries.

- [ ] 7. Copy `treatment-ids.mjs` to `sites/coop-peer/engines/treatment-ids.mjs` (identical file, cross-peer contract).
      Files: `sites/coop-peer/engines/treatment-ids.mjs`
      Verify: Diff between agronomy and coop versions is empty.

- [ ] 8. Create `sites/coop-peer/engines/inventory-engine.mjs` with `checkStock(condition, treatmentType)`, `calculateTotal(packs, pricePerPack)` (integer paise math), `generateHoldCode(condition, packs, timestamp)`, `validateReservationRequest(args)`.
      Files: `sites/coop-peer/engines/inventory-engine.mjs`, `sites/coop-peer/engines/test-inventory-engine.mjs`
      Verify: `node --test sites/coop-peer/engines/test-inventory-engine.mjs` passes; tests verify integer paise math (`Math.round(a * b)`), pack-size rounding, hold code determinism.

- [ ] 9. Create `sites/outbreak-peer/engines/advisory-engine.mjs` with `checkAdvisories(gridCode, crop)`, `validateAnonymousSignal(payload)`, `generateSignalId(gridCode, condition, timestamp)`. Implement whitelist-only PII guard with `additionalProperties: false`, `grid_code` regex `^[A-Z]{2}-\d{2}$`, crop enum, PII pattern rejection.
      Files: `sites/outbreak-peer/engines/advisory-engine.mjs`, `sites/outbreak-peer/engines/test-advisory-engine.mjs`
      Verify: `node --test sites/outbreak-peer/engines/test-advisory-engine.mjs` passes; tests verify PII rejection (phone, email, GPS, image data), grid_code regex enforcement.

- [ ] 10. Create cross-peer contract test `sites/coop-peer/test-contract.mjs` verifying every sprayable `treatment_id` has co-op inventory entry, and viral/healthy IDs return zero-purchase guidance.
       Files: `sites/coop-peer/test-contract.mjs`
       Verify: `node --test sites/coop-peer/test-contract.mjs` passes.

---

## Phase 3: Website Actions

- [ ] 11. Create `sites/coop-peer/app.js` with pure engine functions exported for testing.
       Files: `sites/coop-peer/app.js`
       Verify: `node --test sites/coop-peer/test.js` passes.

- [ ] 12. Create `sites/coop-peer/site-actions.js` with `get_coop_state` (read), `check_stock` (read), `reserve_pickup` (write, triggers browser consent dialog). Synchronous registration. No `user_confirmed` field - `effect: "write"` IS the consent gate.
       Files: `sites/coop-peer/site-actions.js`
       Verify: `node --test sites/coop-peer/test.js` passes.

- [ ] 13. Create `sites/coop-peer/bridge/bridge-actions.js` with `callerOrigins: ["http://localhost:4101"]` for all actions. Import inventory-engine.
       Files: `sites/coop-peer/bridge/bridge-actions.js`
       Verify: `node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs sites/coop-peer` passes (after network built).

- [ ] 14. Create `sites/outbreak-peer/app.js` with pure engine functions exported for testing.
       Files: `sites/outbreak-peer/app.js`
       Verify: `node --test sites/outbreak-peer/test.js` passes.

- [ ] 15. Create `sites/outbreak-peer/site-actions.js` with `get_outbreak_state` (read), `check_advisories` (read), `submit_anonymous_signal` (write, whitelist-only schema, PII validation).
       Files: `sites/outbreak-peer/site-actions.js`
       Verify: `node --test sites/outbreak-peer/test.js` passes.

- [ ] 16. Create `sites/outbreak-peer/bridge/bridge-actions.js` with `callerOrigins: ["http://localhost:4101"]` and PII validation in `execute()`.
       Files: `sites/outbreak-peer/bridge/bridge-actions.js`
       Verify: `node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs sites/outbreak-peer` passes (after network built).

- [ ] 17. Update `sites/agronomy-peer/site-actions.js` to import `condition-normalization.mjs` and `treatment-ids.mjs`. Add `treatment_id` to dosage response.
       Files: `sites/agronomy-peer/site-actions.js`
       Verify: `node --test sites/agronomy-peer/test.js` passes; existing tests unchanged.

- [ ] 18. Update `sites/agronomy-peer/bridge/bridge-actions.js` to include `treatment_id` in response.
       Files: `sites/agronomy-peer/bridge/bridge-actions.js`
       Verify: `node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs sites/agronomy-peer` passes.

---

## Phase 4: Network Configuration

- [ ] 19. Create `sites/coop-peer/coop_peer.hocon` with front agent `coop_assistant`, `max_steps: 4`, tools `[website_get_coop_state, website_check_stock, website_reserve_pickup]`.
       Files: `sites/coop-peer/coop_peer.hocon`
       Verify: File exists with valid HOCON syntax.

- [ ] 20. Create `sites/coop-peer/agent-manifest.json` with `allowed_peers: []` (inbound-only), `actions.module: "./site-actions.js"`, `actions.bridge: "./bridge/action-bridge.html"`.
       Files: `sites/coop-peer/agent-manifest.json`
       Verify: Valid JSON; `node -e "JSON.parse(require('fs').readFileSync('sites/coop-peer/agent-manifest.json'))"` succeeds.

- [ ] 21. Create `sites/outbreak-peer/outbreak_peer.hocon` with front agent `outbreak_assistant`, `max_steps: 4`, tools `[website_get_outbreak_state, website_check_advisories, website_submit_anonymous_signal]`.
       Files: `sites/outbreak-peer/outbreak_peer.hocon`
       Verify: File exists with valid HOCON syntax.

- [ ] 22. Create `sites/outbreak-peer/agent-manifest.json` with `allowed_peers: []` (inbound-only), `actions.module: "./site-actions.js"`, `actions.bridge: "./bridge/action-bridge.html"`.
       Files: `sites/outbreak-peer/agent-manifest.json`
       Verify: Valid JSON.

- [ ] 23. Update `sites/hub/fieldsense_hub.hocon` to add all 3 peers in `link_labels`: `http://127.0.0.1:4102/agronomy_peer`, `http://127.0.0.2:4103/coop_peer`, `http://127.0.0.3:4104/outbreak_peer`. Update `partner_rules` text.
       Files: `sites/hub/fieldsense_hub.hocon`
       Verify: HOCON syntax valid; all 3 peers listed.

- [ ] 24. Update `sites/hub/agent-manifest.json` to add all 3 peers to `allowed_peers` array.
       Files: `sites/hub/agent-manifest.json`
       Verify: JSON valid; `allowed_peers` contains all 3 peer URLs.

- [ ] 25. Create `sites/coop-peer/test.js` with unit tests for co-op actions using `node:test`.
       Files: `sites/coop-peer/test.js`
       Verify: `node --test sites/coop-peer/test.js` passes.

- [ ] 26. Create `sites/outbreak-peer/test.js` with unit tests for outbreak actions including PII rejection tests.
       Files: `sites/outbreak-peer/test.js`
       Verify: `node --test sites/outbreak-peer/test.js` passes.

- [ ] 27. Build all 4 networks via `build_network.mjs`: hub, agronomy-peer, coop-peer, outbreak-peer.
       Files: Generated `*.network.json` files in each site directory.
       Verify: 
       ```
       cd sites/hub && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs fieldsense_hub.hocon --manifest agent-manifest.json
       cd sites/agronomy-peer && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs agronomy_peer.hocon --manifest agent-manifest.json
       cd sites/coop-peer && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs coop_peer.hocon --manifest agent-manifest.json
       cd sites/outbreak-peer && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs outbreak_peer.hocon --manifest agent-manifest.json
       ```

- [ ] 28. Run full conformance check on all 4 origins: `node reference/agentic-web/conformance/check_site.mjs` for each site.
       Verify: All 4 origins pass 22/22 conformance checks with 0 failures.

- [ ] 29. Run partner bridge checks on all 3 peers: `node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs` for agronomy-peer, coop-peer, outbreak-peer.
       Verify: All 3 peers pass partner bridge validation.

---

## Digest

### Files to Create/Modify

| File | Block/Signature | Purpose | Test Coverage |
|------|-----------------|---------|---------------|
| `sites/coop-peer/runtime/` | Copy from agronomy-peer | Untouched OAW runtime | N/A |
| `sites/coop-peer/_headers` | CORS headers | Cross-origin access | N/A |
| `sites/coop-peer/index.html` | Main page | Entry point | N/A |
| `sites/coop-peer/app.js` | Engine exports | Pure functions for testing | `test.js` |
| `sites/coop-peer/site-actions.js` | `registerActions(actions)` | Website actions | `test.js` |
| `sites/coop-peer/bridge/bridge-actions.js` | `registerActions(actions)` | Bridge actions with callerOrigins | `check_partner.mjs` |
| `sites/coop-peer/engines/treatment-ids.mjs` | `TREATMENT_IDS`, `getTreatmentId(crop, condition)` | Canonical treatment IDs | `test-treatment-ids.mjs` |
| `sites/coop-peer/engines/inventory-engine.mjs` | `checkStock()`, `calculateTotal()`, `generateHoldCode()` | Integer paise math | `test-inventory-engine.mjs` |
| `sites/coop-peer/test.js` | Node:test suite | Unit tests | Self-verifying |
| `sites/coop-peer/test-contract.mjs` | Cross-peer contract | Sprayable IDs in inventory | Self-verifying |
| `sites/coop-peer/coop_peer.hocon` | HOCON config | Agent network definition | `build_network.mjs` |
| `sites/coop-peer/agent-manifest.json` | JSON manifest | Site metadata | `check_site.mjs` |
| `sites/outbreak-peer/runtime/` | Copy from agronomy-peer | Untouched OAW runtime | N/A |
| `sites/outbreak-peer/_headers` | CORS headers | Cross-origin access | N/A |
| `sites/outbreak-peer/index.html` | Main page | Entry point | N/A |
| `sites/outbreak-peer/app.js` | Engine exports | Pure functions for testing | `test.js` |
| `sites/outbreak-peer/site-actions.js` | `registerActions(actions)` | Website actions | `test.js` |
| `sites/outbreak-peer/bridge/bridge-actions.js` | `registerActions(actions)` | Bridge actions with callerOrigins | `check_partner.mjs` |
| `sites/outbreak-peer/engines/advisory-engine.mjs` | `checkAdvisories()`, `validateAnonymousSignal()` | PII guard | `test-advisory-engine.mjs` |
| `sites/outbreak-peer/test.js` | Node:test suite | Unit tests | Self-verifying |
| `sites/outbreak-peer/outbreak_peer.hocon` | HOCON config | Agent network definition | `build_network.mjs` |
| `sites/outbreak-peer/agent-manifest.json` | JSON manifest | Site metadata | `check_site.mjs` |
| `sites/agronomy-peer/engines/treatment-ids.mjs` | `TREATMENT_IDS`, `getTreatmentId()` | Canonical treatment IDs (source of truth) | `test-treatment-ids.mjs` |
| `sites/agronomy-peer/engines/condition-normalization.mjs` | `CONDITION_MAP`, `normalizeCondition(label)` | 38-class normalization | `test-condition-normalization.mjs` |
| `sites/agronomy-peer/site-actions.js` | `calculateDosageAction()` | Add treatment_id to response | `test.js` |
| `sites/agronomy-peer/bridge/bridge-actions.js` | `calculateDosageAction()` | Add treatment_id to response | `check_partner.mjs` |
| `sites/hub/fieldsense_hub.hocon` | `link_labels` | Add coop_peer, outbreak_peer | `build_network.mjs` |
| `sites/hub/agent-manifest.json` | `allowed_peers` | Add 2 new peer URLs | `check_site.mjs` |
| `scripts/dev-servers.mjs` | `ORIGINS` array | Add coop-peer, outbreak-peer entries | Manual: 4 servers start |
| `scripts/configure-origins.mjs` | New file | Environment switching | `--help` output |

### Verification Commands

```bash
# Build all networks
cd sites/hub && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs fieldsense_hub.hocon --manifest agent-manifest.json
cd ../agronomy-peer && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs agronomy_peer.hocon --manifest agent-manifest.json
cd ../coop-peer && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs coop_peer.hocon --manifest agent-manifest.json
cd ../outbreak-peer && node ../../reference/agentic-web/skills/agentify-website/scripts/build_network.mjs outbreak_peer.hocon --manifest agent-manifest.json

# Run all unit tests
node --test sites/agronomy-peer/test.js
node --test sites/agronomy-peer/engines/test-*.mjs
node --test sites/coop-peer/test.js
node --test sites/coop-peer/engines/test-*.mjs
node --test sites/coop-peer/test-contract.mjs
node --test sites/outbreak-peer/test.js
node --test sites/outbreak-peer/engines/test-*.mjs

# Run conformance checks (expect 22/22 on all origins)
node reference/agentic-web/conformance/check_site.mjs sites/hub
node reference/agentic-web/conformance/check_site.mjs sites/agronomy-peer
node reference/agentic-web/conformance/check_site.mjs sites/coop-peer
node reference/agentic-web/conformance/check_site.mjs sites/outbreak-peer

# Run partner bridge checks
node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs sites/agronomy-peer
node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs sites/coop-peer
node reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs sites/outbreak-peer

# Start dev servers
node scripts/dev-servers.mjs
```

### Key Patterns from Existing Codebase

1. **Synchronous Action Registration** (from `sites/agronomy-peer/site-actions.js`):
   - Actions registered synchronously in `registerActions(actions)`
   - ONNX loaded lazily on first `execute()` call

2. **Bridge Actions Pattern** (from `sites/agronomy-peer/bridge/bridge-actions.js`):
   - `callerOrigins: ["http://localhost:4101"]` restricts to Hub
   - `availability: "bridge"` marks as cross-origin callable
   - `effect: "write"` triggers browser consent dialog (no `user_confirmed` field)

3. **HOCON Configuration** (from `sites/agronomy-peer/agronomy_peer.hocon`):
   - `link_labels` maps peer URLs to display names
   - `tools` array lists `website_*` action names
   - `partner_rules` describes consent flow

4. **Agent Manifest** (from `sites/agronomy-peer/agent-manifest.json`):
   - `allowed_peers: []` for inbound-only peers
   - `actions.module` and `actions.bridge` paths
   - `actions.agentTools` lists action names

5. **38 PlantVillage Classes** (from `sites/hub/models/config.json`):
   - id2label maps indices 0-37 to condition names
   - Crop extraction: "Apple Scab" → "Apple", "Tomato with Late Blight" → "Tomato"

### What Was Verified

- `sites/hub` and `sites/agronomy-peer` pass 22/22 conformance checks (per task description)
- ONNX inference working with real model (per task description)
- `scripts/dev-servers.mjs` serves 2 origins currently
- `build_network.mjs` and `check_partner.mjs` scripts exist in reference/agentic-web
- `check_site.mjs` exists in reference/agentic-web/conformance/
