# Implementation Plan: Real In-Browser ONNX Inference

Wire real in-browser ONNX inference into the FieldSense Mesh Hub without regressing any OAW conformance checks.

## Verification Context

- **Build command:** `node scripts/verify-all.mjs` (syncs packages, builds networks, runs unit tests)
- **Conformance command:** `node scripts/verify-all.mjs --conformance` (requires dev servers running on ports 4101, 4102)
- **Unit tests:** `node --test packages/oaw-local-ml-action/test.js sites/agronomy-peer/test.js`
- **Current state:** 22 conformance checks pass (site.url through page.key in criteria.mjs)
- **Model:** `sites/hub/models/leaf_model.onnx` (9.2 MB, under 25 MB limit)
- **Labels:** 38 PlantVillage classes in `sites/hub/models/config.json` (id2label)
- **Preprocessing:** mean=[0.5,0.5,0.5], std=[0.5,0.5,0.5] from `preprocessor_config.json`

---

- [ ] 1. Update scripts/sync-packages.mjs to copy onnxruntime-web WASM files to sites/hub/vendor/ort/.
      Copy `ort.wasm.min.mjs` and `ort-wasm-simd-threaded.wasm` from node_modules/onnxruntime-web/dist/ to sites/hub/vendor/ort/. The WASM file is 14.8 MB (under 25 MB Cloudflare limit). Keep existing sync of oaw-local-ml-action.
      Files: scripts/sync-packages.mjs
      Verify: `node scripts/sync-packages.mjs` — check that `sites/hub/vendor/ort/ort.wasm.min.mjs` and `sites/hub/vendor/ort/ort-wasm-simd-threaded.wasm` exist.

- [ ] 2. Implement real ONNX inference in packages/oaw-local-ml-action/index.js with self-hosted WASM.
      Replace CDN import with self-hosted WASM from `./vendor/ort/ort.wasm.min.mjs`. Set `ort.env.wasm.numThreads = 1` and `ort.env.wasm.wasmPaths = './vendor/ort/'`. Load config.json and preprocessor_config.json dynamically. Use mean=[0.5,0.5,0.5] and std=[0.5,0.5,0.5] for preprocessing (maps pixels to [-1, 1]). Parse id2label for 38 PlantVillage classes. Remove mock fallback in browser - surface clear error if model fails. Keep mockFallback for `node --test` only.
      Files: packages/oaw-local-ml-action/index.js
      Verify: `node --test packages/oaw-local-ml-action/test.js` — all 4 existing tests pass.

- [ ] 3. Update sites/hub/site-actions.js with proper inputSchema and lazy ONNX session initialization.
      Change inputSchema to have explicit properties with flat primitives: `{ sample_id: { type: "string", description: "Image source: 'uploaded' or 'sample_1' through 'sample_4'" } }`. Remove empty properties object. Keep action registration synchronous. Load ONNX session lazily on first inference. Wire to real inference from oaw-local-ml-action.
      Files: sites/hub/site-actions.js
      Verify: `node scripts/verify-all.mjs` — network builds, unit tests pass.

- [ ] 4. Update sites/hub/script.js to wire sample buttons to real sample images and manage image state.
      Store uploaded/selected image in browser memory (window.state or module-level variable). Pass sample_id to diagnose_leaf action instead of imageData. Load sample images from `./assets/samples/sample_1.jpg` through `sample_4.jpg`. Handle file upload to store image locally and pass `sample_id: "uploaded"`.
      Files: sites/hub/script.js
      Verify: Manual test in browser — sample buttons trigger diagnosis, file upload works.

- [ ] 5. Update sites/hub/index.html with 4 sample test buttons for judges.
      Replace 2 sample buttons with 4 buttons: "Sample 1: Apple Scab", "Sample 2: Tomato Late Blight", "Sample 3: Healthy Tomato", "Sample 4: Corn Rust". These labels match PlantVillage classes from config.json.
      Files: sites/hub/index.html
      Verify: `node scripts/verify-all.mjs` — network builds, no conformance regressions.

- [ ] 6. Add placeholder instructions in sites/hub/assets/samples/ for real PlantVillage images.
      Update the 4 placeholder .txt files with specific instructions: which PlantVillage class to use, where to download from (PlantVillage dataset), and exact filename. Judges can drop real JPGs to replace placeholders.
      Files: sites/hub/assets/samples/sample_1.jpg.placeholder.txt, sample_2.jpg.placeholder.txt, sample_3.jpg.placeholder.txt, sample_4.jpg.placeholder.txt
      Verify: Placeholders clearly instruct where to get real images.

- [ ] 7. Run full verification and conformance checks.
      Start dev servers with `node scripts/dev-servers.mjs`, then run `node scripts/verify-all.mjs --conformance` to confirm 22/22 checks pass for both hub and agronomy-peer.
      Files: (none - verification only)
      Verify: `node scripts/verify-all.mjs --conformance` — all 22 checks pass for both origins.

---

## Digest

| File | Block to Change | Test Coverage | Verification |
|------|----------------|---------------|--------------|
| `scripts/sync-packages.mjs` | Add sync entry for onnxruntime-web files after line 16 | No direct test | `node scripts/sync-packages.mjs` creates vendor/ort files |
| `packages/oaw-local-ml-action/index.js` | Replace CDN import (line 64), update preprocessing (lines 27-44), add config loading, remove browser mock | `node --test packages/oaw-local-ml-action/test.js` (4 tests) | Unit tests pass |
| `sites/hub/site-actions.js` | Update inputSchema (lines 43-47), wire real inference | Network build via verify-all.mjs | `node scripts/verify-all.mjs` passes |
| `sites/hub/script.js` | Add state management, update sample button handlers (lines 55-62), update diagnoseLeaf call | Manual browser test | Buttons work in browser |
| `sites/hub/index.html` | Replace 2 sample buttons with 4 (lines 31-32) | No direct test | HTML valid, buttons render |
| `sites/hub/assets/samples/*.txt` | Update placeholder instructions | No test | Clear instructions for judges |

**Key Constraints Verified:**
- Model file: 9.2 MB (under 25 MB Cloudflare limit)
- WASM file: 14.8 MB (under 25 MB limit)
- No CDN scripts (self-hosted WASM from vendor/ort/)
- Single-threaded ONNX (no COOP/COEP headers needed)
- Synchronous action registration (session loaded lazily)
- Flat primitive inputSchema (sample_id string only)
- Zero image bytes uploaded (inference stays local)
