# FieldSense Mesh: Steering Rules (Open Agentic Web Challenge)

## Product Thesis
FieldSense Mesh is zero-cloud-cost multimodal public infrastructure on the Open Agentic Web. Public agricultural extension agencies deploy a 4-origin static agent mesh for $0 in server/GPU costs. Users drop a crop leaf photo into the browser, an in-browser ONNX Runtime Web vision model diagnoses it locally with 0 image bytes uploaded, and 3 independent static peer origins handle deterministic agronomy dosage math, local co-op stock/reservations, and consent-gated anonymous outbreak reporting.

## Non-Negotiable Architecture Rules
1. **Strict Spec Conformance:** Always read `./reference/agentic-web` for the exact `.json` agent network schema, `runtime` integration, `website_*` action contract, and `conformance/check_site.mjs` checks. NEVER invent or guess OAW schema fields.
2. **Untouched OAW Runtime:** NEVER fork, patch, or modify the official OAW browser `runtime`. Register all local ML and domain capabilities strictly as standard `website_*` actions exposed by the host page.
3. **Pure Static Web Stack:** Use plain HTML5, modern CSS, and native ES Modules (`type="module"`). NO React, Next.js, Vite, Webpack, Tailwind build steps, or backend servers. Every origin must deploy cleanly as static files (Cloudflare Pages / GitHub Pages).
4. **4 Truly Separate Origins:** Keep each origin strictly isolated in its own directory (`sites/hub`, `sites/agronomy-peer`, `sites/coop-peer`, `sites/outbreak-peer`) with independent static hosting config (`_headers` with `Access-Control-Allow-Origin: *`) and local multi-port dev scripts (ports 4101, 4102, 4103, 4104).
5. **Single-Threaded ONNX (No COOP/COEP):** Use `onnxruntime-web` with `ort.env.wasm.numThreads = 1` by default (WebGPU optional fallback). NEVER add `Cross-Origin-Opener-Policy` or `Cross-Origin-Embedder-Policy` headers, as they break cross-origin OAW peer fetches. Target a quantized INT8/FP16 vision model under 12 MB.
6. **Zero Image Uploads & Strict Privacy Boundary:** Raw image bytes, canvas pixels, farmer identity, and exact plot coordinates MUST stay inside browser memory (`sly_data` / local state). Only structured diagnosis JSON (`{crop, condition, confidence, severity_band, top_k}`) may cross to peer agents, and regional outbreak alerts require an explicit human consent card sending only coarse grid + disease class.
7. **Deterministic Code for All Binding Math & Gates:** NEVER let an LLM calculate pesticide/organic dosage, pre-harvest safety intervals, unit prices, total costs, stock holds, or consent rules. Implement all binding calculations as pure, zero-dependency ES modules tested with `node --test`.
8. **Zero-Key Judge Mode + Live Mozilla Otari BYOK:** Support both an instant Zero-Key Demo Mode (running the real local ONNX model and real cross-origin deterministic peer calls without an API key) and live Mozilla Otari BYOK (defaulting to `alibaba/qwen3.8-flash` and auto-routing `otk_v1_eu_` keys to the EU endpoint vs. global endpoint to avoid HTTP 421 errors).
9. **Reusable Community Package:** Extract the ONNX-to-OAW action bridge into `packages/oaw-local-ml-action` as a clean, documented, zero-framework ES module usable by any OAW developer in ~15 lines of JS.

## Verification Standard
- All pure logic modules must pass `node --test`.
- Every origin must pass `node ./reference/agentic-web/conformance/check_site.mjs` with 0 failures.
- Bundle 4 real sample leaf images inside `sites/hub/assets/samples/` with 1-click test buttons so judges can verify live inference in under 5 seconds.

## Verified OAW Runtime Constraints (Do Not Regress)
- **Synchronous Action Registration:** Register all `website_*` actions synchronously inside `js/site-actions.js` (never await model loading during registration). Load the ONNX session lazily on first inference or in the background after startup.
- **Strict Input Schemas:** Every `type: "object"` field inside an action's `inputSchema` MUST define explicit `properties` (empty object schemas fail OAW validation). Prefer flat primitive fields (strings/numbers/booleans) whenever possible.
- **Self-Hosted ONNX Runtime (Zero CDN Scripts):** Never load `onnxruntime-web` from a third-party CDN. Sync `ort.wasm.min.mjs` and its `.wasm`/glue files from `node_modules/onnxruntime-web/dist/` into `sites/hub/vendor/ort/` and set `ort.env.wasm.wasmPaths = './vendor/ort/'` with `ort.env.wasm.numThreads = 1`.
- **Model Preprocessing:** Read `image_mean` and `image_std` dynamically from `sites/hub/models/preprocessor_config.json` (this MobileNetV2 model uses `[0.5, 0.5, 0.5]`, mapping pixels to `[-1, 1]`, not ImageNet constants) and map class indices using `config.json` (`id2label`).
- **4 Distinct Local Hostnames:** Serve origins on separate loopback hostnames so saved LLM key cookies never leak across peers: `http://localhost:4101` (hub), `http://127.0.0.1:4102` (agronomy), `http://127.0.0.2:4103` (coop), `http://127.0.0.3:4104` (outbreak).