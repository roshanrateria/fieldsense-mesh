# @oaw/local-ml-action

Zero-upload ONNX vision inference as an OAW `website_*` action. Run ML models entirely in-browser with zero bytes uploaded.

## Quickstart (15 lines)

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

## Features

- **Zero Image Uploads** - All inference happens locally in the browser
- **Self-Hosted ONNX Runtime** - No CDN dependencies, works offline
- **No COOP/COEP Headers** - Single-threaded WASM for cross-origin OAW peers
- **Relative Path Resolution** - Works on root domains and GitHub Pages subpaths
- **TypeScript Types** - Full type definitions included

## Setup

1. Install ONNX Runtime Web:
   ```bash
   npm install onnxruntime-web
   ```

2. Sync ONNX WASM files to your site:
   ```bash
   cp node_modules/onnxruntime-web/dist/ort.wasm.min.mjs sites/your-site/vendor/ort/
   cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.* sites/your-site/vendor/ort/
   ```

3. Add your ONNX model and config files to `sites/your-site/models/`

## Model Config Format

**config.json**:
```json
{
  "id2label": {
    "0": "Apple Scab",
    "1": "Tomato with Late Blight",
    "2": "Healthy Grape Plant"
  },
  "image_size": 224
}
```

**preprocessor_config.json**:
```json
{
  "image_mean": [0.5, 0.5, 0.5],
  "image_std": [0.5, 0.5, 0.5]
}
```

## API

### `createLocalMlAction(config)`

Creates an OAW action for local ONNX inference.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `modelPath` | string | `./models/model.onnx` | Path to ONNX model |
| `configPath` | string | `./models/config.json` | Path to model config |
| `preprocessorPath` | string | `./models/preprocessor_config.json` | Path to preprocessor config |
| `modelBaseUrl` | string | `document.baseURI` | Base URL for model files |
| `wasmBaseUrl` | string | `document.baseURI` | Base URL for WASM files |
| `inputSize` | number | `224` | Input image dimension |
| `actionName` | string | `diagnose_leaf` | OAW action name |

### Result Structure

```javascript
{
  crop: "Tomato",
  condition: "Tomato with Late Blight",
  confidence: 0.847,
  severity_band: "high",
  top_k: [{ condition, probability }, ...],
  inference_ms: 234,
  model_source: "onnx-wasm-local",
  image_bytes_uploaded: 0  // Always 0 - privacy invariant
}
```

## License

MIT
