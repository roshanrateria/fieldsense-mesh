# ONNX Models Directory

Place your quantized leaf disease classification model here:

- `leaf_model_int8.onnx` - INT8 quantized model (target < 12 MB)

The model should accept a 224x224 RGB image tensor (NCHW format) and output
class logits for the following labels:

1. healthy
2. rust
3. blight
4. mosaic_virus
5. powdery_mildew

For development/testing without a real model, the action uses mockFallback mode.
