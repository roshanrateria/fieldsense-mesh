# FieldSense Mesh

[![Verify](https://github.com/roshanrateria/fieldsense-mesh/actions/workflows/verify.yml/badge.svg)](https://github.com/roshanrateria/fieldsense-mesh/actions/workflows/verify.yml)
![OAW conformance](https://img.shields.io/badge/conformance-4%2F4%20PASS%20%C2%B7%200%20WARN-brightgreen)
![Image uploads](https://img.shields.io/badge/image%20uploads-0%20B-blue)
![License](https://img.shields.io/badge/license-MIT-green)

**Source:** [github.com/roshanrateria/fieldsense-mesh](https://github.com/roshanrateria/fieldsense-mesh)

Privacy-first crop leaf disease diagnosis and a four-origin agent mesh that runs entirely from static HTTPS sites. Leaf photos are classified in the visitor's browser with ONNX Runtime Web — **zero image bytes are uploaded** — and deterministic peer agents handle treatment dosage, co-op stock, and regional outbreak advisories.

![FieldSense Mesh architecture cover](demo/screenshots/00-cover-architecture.png)

## Watch the Demo

- **Final submission video (1:57, 1080p):** [Watch on YouTube](https://youtu.be/-W92LPlg-EI)
- Local render: `demo/video/fieldsense-final-submission.mp4` (gitignored build artifact)
- Captions: `demo/video/fieldsense-final-submission.srt`

## Live Four-Origin Mesh

All four origins are static Cloudflare Pages deployments with `Access-Control-Allow-Origin: *`, no COOP/COEP headers, and no API keys in the published files.

| Origin | Role | Agent actions | Published manifest |
|---|---|---|---|
| [fieldsense-mesh-hub.pages.dev](https://fieldsense-mesh-hub.pages.dev/) | Visitor entry point, local ONNX leaf diagnosis, privacy monitor, and optional BYOK assistant | `get_hub_state`, `diagnose_leaf` | [agent-manifest.json](https://fieldsense-mesh-hub.pages.dev/agent-manifest.json) · [network](https://fieldsense-mesh-hub.pages.dev/fieldsense_hub.network.json) |
| [fieldsense-mesh-agronomy.pages.dev](https://fieldsense-mesh-agronomy.pages.dev/) | Deterministic treatment dosage, total quantity, and pre-harvest interval calculator | `get_agronomy_state`, `calculate_dosage` | [agent-manifest.json](https://fieldsense-mesh-agronomy.pages.dev/agent-manifest.json) · [network](https://fieldsense-mesh-agronomy.pages.dev/agronomy_peer.network.json) |
| [fieldsense-mesh-coop.pages.dev](https://fieldsense-mesh-coop.pages.dev/) | Co-op inventory, pricing, and consent-gated pickup holds (`reserve_pickup` is `irreversible`) | `get_coop_state`, `check_stock`, `reserve_pickup` | [agent-manifest.json](https://fieldsense-mesh-coop.pages.dev/agent-manifest.json) · [network](https://fieldsense-mesh-coop.pages.dev/coop_peer.network.json) |
| [fieldsense-mesh-outbreak.pages.dev](https://fieldsense-mesh-outbreak.pages.dev/) | Regional disease advisories and whitelist-only anonymous signals (`submit_anonymous_signal` is `irreversible`) | `get_outbreak_state`, `check_advisories`, `submit_anonymous_signal` | [agent-manifest.json](https://fieldsense-mesh-outbreak.pages.dev/agent-manifest.json) · [network](https://fieldsense-mesh-outbreak.pages.dev/outbreak_peer.network.json) |

## How It Works & Privacy Guarantees

1. **Local vision, zero uploads.** The Hub loads an ~8.8 MiB MobileNetV2 ONNX model and self-hosted ONNX Runtime Web WASM from its own origin. Image classification runs in the browser, every result reports `image_bytes_uploaded: 0`, and the privacy monitor keeps the image upload counter at **0 B**.
2. **Four-origin cascade over the OAW action bridge.** A diagnosis becomes a deterministic dosage request to Agronomy, then a stock and price request to Co-op, plus advisory lookup at Outbreak. The peers compute facts in code rather than asking a model to invent numbers.
3. **Consent before irreversible work.** `reserve_pickup` on Co-op and `submit_anonymous_signal` on Outbreak are marked `irreversible`. The Hub opens the owning peer's origin in a popup, the peer displays its confirmation dialog, and nothing runs until the visitor confirms or approves the action.
4. **PII guard on anonymous signals.** Outbreak accepts a strict whitelist of fields only and rejects unknown fields plus phone numbers, email addresses, GPS coordinates, and image data URIs.
5. **No cloud backend or image transport.** The deterministic four-origin demo needs no API key. The optional assistant chat uses an Otari or visitor-supplied (BYOK) model router for text only; photos never enter those requests.
6. **Official runtime untouched.** Each site's `runtime/` directory is byte-for-byte identical to the reference OAW runtime, and the reusable package is vendored in sync. No source maps are deployed, no site file exceeds 25 MiB, and no API keys are baked into `sites/`.

## Package Quickstart: `@oaw/local-ml-action`

Wrap local ONNX vision inference as an OAW `website_*` action in 15 lines. Full API details are in [`packages/oaw-local-ml-action/README.md`](packages/oaw-local-ml-action/README.md) and on [GitHub](https://github.com/roshanrateria/fieldsense-mesh/tree/main/packages/oaw-local-ml-action).

```javascript
import { createLocalMlAction } from '@oaw/local-ml-action';

const action = await createLocalMlAction({
  modelPath: './models/leaf_model.onnx',
  configPath: './models/config.json',
  preprocessorPath: './models/preprocessor_config.json',
  actionName: 'diagnose_leaf'
});

// Register with OAW runtime (sync, before session starts)
window.oawActions = window.oawActions || {};
window.oawActions.diagnose_leaf = action;
```

## Verification Proof

- **Live OAW conformance + partner bridges:** `npm run report:conformance` runs the official `check_site.mjs` against all four live HTTPS origins and `check_partner.mjs` for all three peer bridges from the Hub origin. The saved report in [`docs/conformance-report.txt`](https://github.com/roshanrateria/fieldsense-mesh/blob/main/docs/conformance-report.txt) records **7/7 PASS, 0 WARN, 0 FAIL**, including `PASS P4 page.asks` on Co-op Peer and Outbreak Peer.
- **Local verification:** `node scripts/verify-all.mjs --conformance` passes **20/20 checks** (vendored package sync, runtime integrity on all four sites, zero-warning network builds, unit tests, 4/4 local conformance checks with `PASS P4 page.asks` on Co-op/Outbreak, and 3/3 partner bridge checks). Local HTTP checks only carry the checker's expected `S2 site.https` note.
- **Unit tests:** all 9 package, peer, engine, and cross-peer contract test files pass (**156 tests**).
- **End-to-end:** `npm run test:e2e` passes all Playwright tests — real in-browser ONNX inference for all five samples, strict 0 console/page/network errors, real popup consent flows, PII rejection, and the live BYOK four-origin flow.
- **CI:** [`.github/workflows/verify.yml`](https://github.com/roshanrateria/fieldsense-mesh/blob/main/.github/workflows/verify.yml) runs on push and pull request on `ubuntu-latest` with Node 22 and zero secrets: package sync, package/peer unit tests, all four network builds with zero warnings, `_headers` CORS/no-COOP/COEP checks, and repository hygiene checks.

## Quickstart

```bash
npm install
npm run dev                          # http://localhost:4101 (Hub) and peers on 4102-4104
npm run test:e2e                     # full Playwright E2E suite
node scripts/verify-all.mjs --conformance
npm run report:conformance           # refresh docs/conformance-report.txt from live HTTPS origins
npm run deploy:cf -- --dry-run       # validate production configuration without deploying
```

`npm run deploy:cf` deploys all four static sites when Cloudflare credentials are configured locally; no credentials belong in this repository.

## Screenshot Gallery

### Hub overview — local diagnosis and privacy monitor
![FieldSense Hub overview](demo/screenshots/01-hub-overview.png)

### Local ONNX diagnosis — 0 B uploaded
![Local ONNX leaf diagnosis](demo/screenshots/02-local-onnx-diagnosis.png)

### Four-origin cascade across Agronomy, Co-op, and Outbreak
![Four-origin cascade](demo/screenshots/03-four-origin-cascade.png)

### Consent gate and PII guard
![Consent and PII guard](demo/screenshots/04-consent-and-pii-guard.png)

## Repository Guide

- `packages/oaw-local-ml-action/` — reusable zero-upload ONNX action package.
- `sites/` — the four static origins (`hub`, `agronomy-peer`, `coop-peer`, `outbreak-peer`).
- `tests/e2e/` — Playwright E2E suite covering inference, privacy, consent, PII, and live BYOK flow.
- `scripts/` — local servers, verification, report saver, deployment, and demo-video tooling.
- `docs/OAW_DIRECTORY_PR.md` — ready-to-paste directory PR title, description, and table rows.
- `docs/conformance-report.txt` — timestamped live conformance and partner-bridge report.

## License

MIT — see [`LICENSE`](LICENSE).
