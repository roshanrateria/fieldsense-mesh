import { createLeafDiagnosisAction } from '../../packages/oaw-local-ml-action/index.js';

const AGRONOMY_PEER_URL = 'http://localhost:4102';

const auditLog = {
  entries: [],
  log(type, url, bytes) {
    this.entries.push({ type, url, bytes, timestamp: new Date().toISOString() });
    this.render();
  },
  render() {
    const el = document.getElementById('audit-log');
    el.innerHTML = this.entries.map(e => 
      `<div class="audit-entry">${e.timestamp.split('T')[1].split('.')[0]} ${e.type} ${e.url} <span class="bytes">${e.bytes} bytes</span></div>`
    ).join('');
  }
};

const originalFetch = window.fetch;
window.fetch = async function(...args) {
  const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || 'unknown';
  const body = args[1]?.body;
  let byteCount = body ? (typeof body === 'string' ? new Blob([body]).size : 0) : 0;
  auditLog.log('GET', url.split('?')[0], byteCount);
  return originalFetch.apply(this, args);
};

let diagnoseAction = null;

async function init() {
  diagnoseAction = await createLeafDiagnosisAction({ 
    mockFallback: true,
    modelPath: './models/leaf_model_int8.onnx',
    labels: ['healthy', 'rust', 'blight', 'mosaic_virus', 'powdery_mildew']
  });
  setupDropZone();
  setupSampleButtons();
}

function setupDropZone() {
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files[0]?.type.startsWith('image/')) processImage(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', (e) => { if (e.target.files[0]) processImage(e.target.files[0]); });
}

function setupSampleButtons() {
  document.querySelectorAll('.sample-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 224;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = btn.dataset.sample === 'healthy' ? '#228B22' : '#8B4513';
      ctx.fillRect(0, 0, 224, 224);
      document.getElementById('preview').src = canvas.toDataURL();
      document.getElementById('preview').style.display = 'block';
      await runDiagnosis(canvas);
    });
  });
}

async function processImage(file) {
  const preview = document.getElementById('preview');
  preview.src = URL.createObjectURL(file);
  preview.style.display = 'block';
  const img = new Image();
  img.onload = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
    await runDiagnosis(canvas);
  };
  img.src = URL.createObjectURL(file);
}

async function runDiagnosis(imageSource) {
  const resultEl = document.getElementById('result');
  resultEl.innerHTML = '<p style="color: #4ade80;">Analyzing...</p>';
  
  const result = await diagnoseAction.execute({ imageData: imageSource });
  
  if (result.ok === false) {
    resultEl.innerHTML = `<p style="color: #ef4444;">Error: ${result.reason}</p>`;
    return;
  }
  
  resultEl.innerHTML = `
    <div class="diagnosis">
      <div class="condition">${result.condition}</div>
      <div class="confidence">Confidence: ${(result.confidence * 100).toFixed(1)}%</div>
      <div class="severity-${result.severity_band}">Severity: ${result.severity_band}</div>
      <div style="margin-top: 0.5rem; font-size: 0.9rem;">
        <strong>Top predictions:</strong>
        <ul style="margin-left: 1rem;">${result.top_k.map(k => `<li>${k.condition}: ${(k.probability * 100).toFixed(1)}%</li>`).join('')}</ul>
      </div>
      <div style="margin-top: 0.5rem; font-size: 0.85rem; color: #888;">
        Inference: ${result.inference_ms}ms | Image bytes uploaded: ${result.image_bytes_uploaded}
      </div>
    </div>`;
}

init();
