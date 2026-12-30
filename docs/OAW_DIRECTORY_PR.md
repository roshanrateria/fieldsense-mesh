# Open Agentic Web Directory PR

Target file in `cognizant-ai-labs/agentic-web`: `docs/agentic_websites.md`.

- Source repository: <https://github.com/roshanrateria/fieldsense-mesh>
- Live conformance report (7/7 PASS · 0 WARN): <https://github.com/roshanrateria/fieldsense-mesh/blob/main/docs/conformance-report.txt>
- Package: <https://github.com/roshanrateria/fieldsense-mesh/tree/main/packages/oaw-local-ml-action>

## PR title

```text
Add FieldSense Mesh (4 origins)
```

## PR description

```markdown
Adds FieldSense Mesh, a privacy-first four-origin static agricultural agent mesh to the Agentic Websites directory.

- **Hub** (`https://fieldsense-mesh-hub.pages.dev/`) runs MobileNetV2 leaf-disease diagnosis entirely in the visitor's browser with self-hosted ONNX Runtime Web. Image uploads stay at **0 B**; the deterministic four-origin demo needs no API key.
- **Agronomy Peer** calculates safe organic/pesticide dosage, total quantity, and pre-harvest intervals in deterministic code.
- **Co-op Peer** checks treatment stock and pricing, and can place a pickup hold behind an explicit confirmation dialog (`reserve_pickup`, marked `irreversible`).
- **Outbreak Peer** serves regional advisories and accepts whitelist-only anonymous signals behind an explicit confirmation dialog (`submit_anonymous_signal`, marked `irreversible`), rejecting phone numbers, emails, GPS coordinates, image data, and unknown fields.

All four live HTTPS origins pass the official Stage 1 `conformance/check_site.mjs` check (4/4 PASS, 0 WARN, 0 FAIL), including `PASS P4 page.asks` on Co-op Peer and Outbreak Peer. All three peer bridges pass `check_partner.mjs` from the live Hub origin. Every origin serves CORS `*`, omits COOP/COEP, publishes no source maps, and ships no API keys.

- Source repository: https://github.com/roshanrateria/fieldsense-mesh
- Live conformance report (7/7 PASS · 0 WARN): https://github.com/roshanrateria/fieldsense-mesh/blob/main/docs/conformance-report.txt
- Reusable package `@oaw/local-ml-action`: https://github.com/roshanrateria/fieldsense-mesh/tree/main/packages/oaw-local-ml-action

License: MIT.
```

## Table rows

Paste these rows into the directory table, which uses the schema `| URL | Name | Description | DevPost Team | Agent URL |`:

| URL | Name | Description | DevPost Team | Agent URL |
|---|---|---|---|---|
|https://fieldsense-mesh-hub.pages.dev/|FieldSense Mesh Hub|Diagnoses crop leaf diseases from photos with a MobileNetV2 ONNX model running entirely in the visitor's browser (zero image bytes uploaded), then coordinates treatment dosage, co-op stock, and regional advisories across three live HTTPS peer origins after consent. Optional text-only BYOK assistant; no image bytes leave the page.| Roshan Rateria (@roshanrateria) | [Link](https://fieldsense-mesh-hub.pages.dev/fieldsense_hub.network.json) |
|https://fieldsense-mesh-agronomy.pages.dev/|FieldSense Agronomy Peer|Deterministic treatment calculator for crop diseases: returns treatment IDs, organic and pesticide application rates, total quantities for a field area, pre-harvest intervals, and maximum seasonal applications. Callable by peers through a read-only action bridge; runs without an API key.| Roshan Rateria (@roshanrateria) | [Link](https://fieldsense-mesh-agronomy.pages.dev/agronomy_peer.network.json) |
|https://fieldsense-mesh-coop.pages.dev/|FieldSense Co-op Peer|Checks treatment stock, unit pricing, and total cost at an agricultural co-op, and places pickup reservation holds with a 24-hour code only after explicit visitor confirmation in the peer's own popup dialog. Callable by peers through its action bridge; `reserve_pickup` is marked irreversible.| Roshan Rateria (@roshanrateria) | [Link](https://fieldsense-mesh-coop.pages.dev/coop_peer.network.json) |
|https://fieldsense-mesh-outbreak.pages.dev/|FieldSense Outbreak Peer|Checks regional crop disease advisories and relief programs, and accepts whitelist-only anonymous outbreak signals after explicit confirmation. Rejects unknown fields and all phone, email, GPS-coordinate, and image-data patterns. Callable by peers through its action bridge; `submit_anonymous_signal` is marked irreversible.| Roshan Rateria (@roshanrateria) | [Link](https://fieldsense-mesh-outbreak.pages.dev/outbreak_peer.network.json) |
