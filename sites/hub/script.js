// Page script for FieldSense Hub
// Exports App.page for site-actions.js

// Peer origins (configured by configure-origins.mjs)
// Each peer runs on its own origin for cookie isolation
const PEER_ORIGINS = {
  agronomy: 'http://localhost:4102',
  coop: 'http://localhost:4103',
  outbreak: 'http://localhost:4104'
};

// OAW Action Bridge Protocol
const PROTOCOL = 'nsdeploy-actions-v1';

// Maps PlantVillage id2label predictions to the whitelisted crop/condition enums
// accepted by peer actions (e.g. submit_anonymous_signal).
const DIAGNOSIS_NORMALIZATION = {
  'Apple Scab': { crop: 'apple', condition: 'scab' },
  'Apple with Black Rot': { crop: 'apple', condition: 'black_rot' },
  'Cedar Apple Rust': { crop: 'apple', condition: 'cedar_rust' },
  'Healthy Apple': { crop: 'apple', condition: 'healthy' },
  'Healthy Blueberry Plant': { crop: 'blueberry', condition: 'healthy' },
  'Cherry with Powdery Mildew': { crop: 'cherry', condition: 'powdery_mildew' },
  'Healthy Cherry Plant': { crop: 'cherry', condition: 'healthy' },
  'Corn (Maize) with Cercospora and Gray Leaf Spot': { crop: 'corn', condition: 'gray_leaf_spot' },
  'Corn (Maize) with Common Rust': { crop: 'corn', condition: 'common_rust' },
  'Corn (Maize) with Northern Leaf Blight': { crop: 'corn', condition: 'northern_leaf_blight' },
  'Healthy Corn (Maize) Plant': { crop: 'corn', condition: 'healthy' },
  'Grape with Black Rot': { crop: 'grape', condition: 'black_rot' },
  'Grape with Esca (Black Measles)': { crop: 'grape', condition: 'esca' },
  'Grape with Isariopsis Leaf Spot': { crop: 'grape', condition: 'isariopsis_leaf_spot' },
  'Healthy Grape Plant': { crop: 'grape', condition: 'healthy' },
  'Orange with Citrus Greening': { crop: 'orange', condition: 'citrus_greening' },
  'Peach with Bacterial Spot': { crop: 'peach', condition: 'bacterial_spot' },
  'Healthy Peach Plant': { crop: 'peach', condition: 'healthy' },
  'Bell Pepper with Bacterial Spot': { crop: 'pepper', condition: 'bacterial_spot' },
  'Healthy Bell Pepper Plant': { crop: 'pepper', condition: 'healthy' },
  'Potato with Early Blight': { crop: 'potato', condition: 'early_blight' },
  'Potato with Late Blight': { crop: 'potato', condition: 'late_blight' },
  'Healthy Potato Plant': { crop: 'potato', condition: 'healthy' },
  'Healthy Raspberry Plant': { crop: 'raspberry', condition: 'healthy' },
  'Healthy Soybean Plant': { crop: 'soybean', condition: 'healthy' },
  'Squash with Powdery Mildew': { crop: 'squash', condition: 'powdery_mildew' },
  'Strawberry with Leaf Scorch': { crop: 'strawberry', condition: 'leaf_scorch' },
  'Healthy Strawberry Plant': { crop: 'strawberry', condition: 'healthy' },
  'Tomato with Bacterial Spot': { crop: 'tomato', condition: 'bacterial_spot' },
  'Tomato with Early Blight': { crop: 'tomato', condition: 'early_blight' },
  'Tomato with Late Blight': { crop: 'tomato', condition: 'late_blight' },
  'Tomato with Leaf Mold': { crop: 'tomato', condition: 'leaf_mold' },
  'Tomato with Septoria Leaf Spot': { crop: 'tomato', condition: 'septoria_leaf_spot' },
  'Tomato with Spider Mites or Two-spotted Spider Mite': { crop: 'tomato', condition: 'spider_mites' },
  'Tomato with Target Spot': { crop: 'tomato', condition: 'target_spot' },
  'Tomato Yellow Leaf Curl Virus': { crop: 'tomato', condition: 'yellow_leaf_curl_virus' },
  'Tomato Mosaic Virus': { crop: 'tomato', condition: 'mosaic_virus' },
  'Healthy Tomato Plant': { crop: 'tomato', condition: 'healthy' }
};

function normalizeDiagnosisLabel(label) {
  return DIAGNOSIS_NORMALIZATION[label] || null;
}

function formatOriginHost(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return String(origin || '').replace(/^https?:\/\//, '') || 'unknown';
  }
}

function createPickupToken() {
  const raw = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `anon-${raw.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
}

function showPiiStatus(kind, lines) {
  const statusEl = document.getElementById('piiTestStatus');
  if (!statusEl) return;
  statusEl.classList.remove('pass', 'fail');
  statusEl.classList.add(kind);
  statusEl.textContent = lines.join('\n');
  statusEl.hidden = false;
}

/**
 * OAW Action Bridge Client
 * Uses iframe + postMessage for read actions
 * Uses popup + postMessage for write actions (requires user confirmation)
 * No HTTP POST - all communication via MessageChannel
 */
class PeerBridgeClient {
  constructor(peerOrigin, peerName) {
    this.origin = peerOrigin;
    this.name = peerName;
    this.url = `${peerOrigin}/bridge/action-bridge.html`;
    this.frame = null;
    this.port = null;
    this.pending = new Map();
    this.seq = 0;
    this.connectPromise = null;
    this.popup = null;
    this.closeWatch = null;
    this.handshakeCleanup = null;
    this.rejectHandshake = null;
  }
  
  async connect() {
    if (this.port) return;
    if (this.connectPromise) return this.connectPromise;
    
    this.connectPromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.cleanup();
        reject(new Error(`Bridge connection timeout for ${this.name}`));
      }, 10000);
      
      // Store cleanup for abort
      this.handshakeCleanup = () => {
        clearTimeout(timeout);
        window.removeEventListener('message', receiveReady);
      };
      this.rejectHandshake = reject;
      
      // Listen for ready message from bridge
      const receiveReady = (event) => {
        if (event.source !== this.frame?.contentWindow) return;
        if (event.origin !== this.origin) return;
        if (event.data?.protocol !== PROTOCOL || event.data?.type !== 'ready') return;
        
        window.removeEventListener('message', receiveReady);
        
        // Create MessageChannel and send connect message
        const channel = new MessageChannel();
        this.port = channel.port1;
        
        this.port.onmessage = ({ data }) => {
          const pending = this.pending.get(data?.id);
          if (!pending) return;
          this.pending.delete(data.id);
          clearTimeout(pending.timer);
          data.ok ? pending.resolve(data.value) : pending.reject(new Error(data.error));
        };
        
        this.frame.contentWindow.postMessage(
          { protocol: PROTOCOL, type: 'connect' },
          this.origin,
          [channel.port2]
        );
        
        clearTimeout(timeout);
        this.handshakeCleanup = null;
        this.rejectHandshake = null;
        resolve();
      };
      
      window.addEventListener('message', receiveReady);
      
      // Create hidden iframe
      this.frame = document.createElement('iframe');
      this.frame.hidden = true;
      this.frame.title = `${this.name} action bridge`;
      this.frame.sandbox = 'allow-scripts allow-same-origin';
      this.frame.src = this.url;
      document.body.append(this.frame);
    });
    
    return this.connectPromise;
  }
  
  /**
   * Connect via popup for write actions
   * Must be called synchronously from a user click handler
   * @param {Window} popupWindow - Already opened popup window
   */
  async connectPopup(popupWindow) {
    if (this.port) return;
    
    this.popup = popupWindow;
    
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.cleanup();
        reject(new Error(`Popup bridge connection timeout for ${this.name}`));
      }, 120000); // Longer timeout for user interaction
      
      // Store cleanup for abort
      this.handshakeCleanup = () => {
        clearTimeout(timeout);
        window.removeEventListener('message', receiveReady);
      };
      this.rejectHandshake = reject;
      
      // Listen for ready message from bridge popup
      const receiveReady = (event) => {
        if (event.source !== this.popup) return;
        if (event.origin !== this.origin) return;
        if (event.data?.protocol !== PROTOCOL || event.data?.type !== 'ready') return;
        
        window.removeEventListener('message', receiveReady);
        
        // Create MessageChannel and send connect message
        const channel = new MessageChannel();
        this.port = channel.port1;
        
        this.port.onmessage = ({ data }) => {
          const pending = this.pending.get(data?.id);
          if (!pending) return;
          this.pending.delete(data.id);
          clearTimeout(pending.timer);
          data.ok ? pending.resolve(data.value) : pending.reject(new Error(data.error));
        };
        
        this.popup.postMessage(
          { protocol: PROTOCOL, type: 'connect' },
          this.origin,
          [channel.port2]
        );
        
        clearTimeout(timeout);
        this.handshakeCleanup = null;
        this.rejectHandshake = null;
        
        // Watch for popup being closed
        this.closeWatch = setInterval(() => {
          if (this.popup?.closed) {
            this.cleanup();
          }
        }, 500);
        
        resolve();
      };
      
      window.addEventListener('message', receiveReady);
    });
  }
  
  /**
   * Call an action with the specified effect
   * @param {string} actionName - Action to call
   * @param {object} args - Action arguments
   * @param {string} effect - 'read' (iframe) or 'write' (popup)
   * @param {Window} [popupWindow] - For write: opened popup window
   */
  async callWithEffect(actionName, args, effect = 'read', popupWindow = null) {
    if (effect === 'write') {
      if (!popupWindow) {
        throw new Error('Popup window required for write actions');
      }
      await this.connectPopup(popupWindow);
    } else {
      await this.connect();
    }
    
    const id = ++this.seq;
    const payloadStr = JSON.stringify({ name: actionName, args });
    const payloadBytes = new Blob([payloadStr]).size;
    
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Action ${actionName} timed out`));
      }, 180000);
      
      this.pending.set(id, { resolve, reject, timer });
      
      this.port.postMessage({
        id,
        type: 'execute',
        name: actionName,
        args,
        requestId: `req-${id}-${Date.now()}`,
        slyData: {}
      });
      
      // Log to Privacy Monitor
      PrivacyMonitor.logCall(this.origin, actionName, payloadBytes);
    });
  }
  
  async call(actionName, args, effect = 'read', popupWindow = null) {
    return this.callWithEffect(actionName, args, effect, popupWindow);
  }
  
  cleanup() {
    // Clear popup interval watcher
    if (this.closeWatch) {
      clearInterval(this.closeWatch);
      this.closeWatch = null;
    }
    
    // Reject any pending handshake
    this.rejectHandshake?.(new Error('Bridge closed'));
    this.rejectHandshake = null;
    this.handshakeCleanup?.();
    this.handshakeCleanup = null;
    
    this.port?.close();
    this.port = null;
    this.frame?.remove();
    this.frame = null;
    this.popup?.close();
    this.popup = null;
    this.connectPromise = null;
    
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Bridge closed'));
    }
    this.pending.clear();
  }
}

// Cache for bridge clients
const bridgeClients = {};

/**
 * Call a peer origin action via OAW bridge
 * @param {string} peerName - 'agronomy', 'coop', or 'outbreak'
 * @param {string} actionName - Action to call
 * @param {object} args - Action arguments
 * @param {object} [options] - Optional settings
 * @param {string} [options.effect='read'] - 'read' (iframe) or 'write' (popup)
 * @param {Window} [options.popupWindow] - For write: opened popup window
 * @returns {Promise<object>} Action result
 */
async function callPeerBridgeAction(peerName, actionName, args, { effect = 'read', popupWindow = null } = {}) {
  const origin = PEER_ORIGINS[peerName];
  if (!origin) {
    throw new Error(`Unknown peer: ${peerName}`);
  }
  
  // For write actions, always create a new client (popup flow)
  // and dispose it (closing the popup) once the action settles.
  // For read actions, reuse cached client (iframe flow)
  if (effect === 'write') {
    const client = new PeerBridgeClient(origin, peerName);
    try {
      return await client.call(actionName, args, effect, popupWindow);
    } finally {
      client.cleanup();
    }
  }
  
  // Get or create client for read actions (iframe flow)
  if (!bridgeClients[peerName]) {
    bridgeClients[peerName] = new PeerBridgeClient(origin, peerName);
  }
  
  return bridgeClients[peerName].call(actionName, args, effect, popupWindow);
}

// Export for configure-origins.mjs to update
export function updatePeerOrigins(newOrigins) {
  Object.assign(PEER_ORIGINS, newOrigins);
  
  // Cleanup existing clients so they reconnect with new origins
  for (const client of Object.values(bridgeClients)) {
    client.cleanup();
  }
  bridgeClients.length = 0;
}

class App {
  static page = {
    version: 1,
    
    getState() {
      return {
        today: new Date().toISOString().split('T')[0],
        version: this.version,
        partner_links: {
          agronomy_peer: PEER_ORIGINS.agronomy,
          coop_peer: PEER_ORIGINS.coop,
          outbreak_peer: PEER_ORIGINS.outbreak
        }
      };
    },
    
    async diagnoseLeaf(imageSource, sampleId = 'uploaded') {
      const { getCurrentImage } = await import('./site-actions.js');
      const currentImage = getCurrentImage() || imageSource;
      
      const { createLeafDiagnosisAction } = await import('./vendor/oaw-local-ml-action/index.js');
      const action = await createLeafDiagnosisAction({ mockFallback: false });
      
      const context = {
        imageData: currentImage,
        pageState: { currentImage }
      };
      
      return action.execute({ sample_id: sampleId }, context);
    }
  };
}

// Export for site-actions.js
export { App };

// Privacy Monitor singleton
const PrivacyMonitor = {
  imageBytesUploaded: 0,
  piiFieldsSent: 0,
  entries: [],
  
  logCall(origin, action, outboundBytes, direction = 'outbound') {
    const entry = {
      time: new Date(),
      origin,
      action,
      bytes: outboundBytes,
      direction,
      blocked: false,
      blockReason: null
    };
    this.entries.push(entry);
    this.render();
    return entry;
  },

  markBlocked(entryOrIndex, reason = 'PII Rejected') {
    const entry = typeof entryOrIndex === 'number'
      ? this.entries[entryOrIndex]
      : entryOrIndex;
    if (!entry) return;
    entry.blocked = true;
    entry.blockReason = reason;
    this.render();
  },
  
  formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  },
  
  formatTime(date) { return date.toTimeString().split(' ')[0]; },
  
  render() {
    const ledger = document.getElementById('originLedger');
    const imageBytesEl = document.getElementById('imageBytesCounter');
    const piiEl = document.getElementById('piiCounter');
    
    if (imageBytesEl) imageBytesEl.textContent = this.formatBytes(this.imageBytesUploaded);
    if (piiEl) piiEl.textContent = this.piiFieldsSent;
    
    if (!ledger) return;
    
    if (this.entries.length === 0) {
      ledger.innerHTML = '<p class="placeholder" style="padding: 1rem; text-align: center;">No cross-origin calls yet</p>';
      return;
    }
    
    ledger.innerHTML = this.entries.map(e => `
      <div class="ledger-entry${e.blocked ? ' blocked' : ''}">
        <span class="time">${this.formatTime(e.time)}</span>
        <span class="origin" title="${e.origin}">${formatOriginHost(e.origin)}</span>
        <span class="action">${e.action}</span>
        ${e.blocked ? `<span class="ledger-status blocked">BLOCKED (${e.blockReason || 'PII Rejected'})</span>` : ''}
        <span class="bytes">${this.formatBytes(e.bytes)}</span>
      </div>
    `).join('');
    
    // Keep the newest appended origin hops in view.
    ledger.scrollTop = ledger.scrollHeight;
  }
};

// State
let currentSampleId = null;
let currentCanvas = null;
let selectedSampleCard = null;

// UI Setup
document.addEventListener('DOMContentLoaded', () => {
  const uploadZone = document.getElementById('uploadZone');
  const fileInput = document.getElementById('fileInput');
  const runDiagnosisBtn = document.getElementById('runDiagnosisBtn');
  const runDemoBtn = document.getElementById('runDemoBtn');
  const resultGrid = document.getElementById('resultGrid');
  const previewCanvas = document.getElementById('previewCanvas');
  const originPill = document.getElementById('originPill');
  
  if (originPill) originPill.textContent = window.location.host;
  PrivacyMonitor.render();
  
  // Sample card selection
  document.querySelectorAll('.sample-card').forEach(card => {
    card.addEventListener('click', async () => {
      if (selectedSampleCard) selectedSampleCard.classList.remove('selected');
      card.classList.add('selected');
      selectedSampleCard = card;
      currentSampleId = card.dataset.sample;
      const sampleId = currentSampleId;
      
      runDiagnosisBtn.disabled = true;
      delete previewCanvas.dataset.loadedSample;
      
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (currentSampleId !== sampleId) return;
        previewCanvas.width = 224;
        previewCanvas.height = 224;
        const ctx = previewCanvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 224, 224);
        currentCanvas = previewCanvas;
        previewCanvas.dataset.loadedSample = sampleId;
        resultGrid.style.display = 'grid';
        runDiagnosisBtn.disabled = false;
      };
      img.onerror = () => {
        if (currentSampleId !== sampleId) return;
        delete previewCanvas.dataset.loadedSample;
        runDiagnosisBtn.disabled = true;
      };
      img.src = `./assets/samples/${currentSampleId}.jpg`;
    });
  });
  
  // Upload zone events
  uploadZone.addEventListener('click', () => fileInput.click());
  uploadZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); uploadZone.classList.add('dragover'); });
  uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
  uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    if (e.dataTransfer.files[0]?.type.startsWith('image/')) handleFileUpload(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', (e) => { if (e.target.files[0]) handleFileUpload(e.target.files[0]); });
  
  async function handleFileUpload(file) {
    if (selectedSampleCard) { selectedSampleCard.classList.remove('selected'); selectedSampleCard = null; }
    currentSampleId = 'uploaded';
    runDiagnosisBtn.disabled = true;
    delete previewCanvas.dataset.loadedSample;
    
    const img = new Image();
    img.onload = () => {
      previewCanvas.width = 224;
      previewCanvas.height = 224;
      const ctx = previewCanvas.getContext('2d');
      const scale = Math.min(224 / img.width, 224 / img.height);
      const w = img.width * scale, h = img.height * scale;
      const x = (224 - w) / 2, y = (224 - h) / 2;
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(0, 0, 224, 224);
      ctx.drawImage(img, x, y, w, h);
      currentCanvas = previewCanvas;
      resultGrid.style.display = 'grid';
      previewCanvas.dataset.loadedSample = 'uploaded';
      runDiagnosisBtn.disabled = false;
    };
    img.src = URL.createObjectURL(file);
  }
  
  runDiagnosisBtn.addEventListener('click', async () => {
    if (!currentCanvas) return;
    const siteActions = await import('./site-actions.js');
    siteActions.setCurrentImage(currentCanvas);
    await runDiagnosis(currentCanvas, currentSampleId);
  });
  
  runDemoBtn.addEventListener('click', () => runFullDemo());
  
  // Starter prompts
  document.querySelectorAll('.starter-prompt').forEach(btn => {
    btn.addEventListener('click', () => {
      const prompt = btn.dataset.prompt;
      const chatInput = document.querySelector('#agent-app input[type="text"], #agent-app textarea');
      if (chatInput) {
        chatInput.value = prompt;
        chatInput.dispatchEvent(new Event('input', { bubbles: true }));
        chatInput.focus();
      }
    });
  });
});

async function runDiagnosis(imageSource, sampleId = 'uploaded') {
  const diagnosisResult = document.getElementById('diagnosisResult');
  const confidenceBars = document.getElementById('confidenceBars');
  const metaRow = document.getElementById('metaRow');
  const inferenceChip = document.getElementById('inferenceChip');
  
  diagnosisResult.dataset.state = 'loading';
  diagnosisResult.dataset.sampleId = sampleId;
  diagnosisResult.innerHTML = '<p class="loading">Analyzing...</p>';
  
  try {
    const siteActions = await import('./site-actions.js');
    siteActions.setCurrentImage(imageSource);
    
    const res = await App.page.diagnoseLeaf(imageSource, sampleId);
    
    if (res.ok === false) {
      diagnosisResult.innerHTML = `<p style="color: var(--severity-critical);">Error: ${res.reason}</p>`;
      return;
    }
    
    const severityClass = res.severity_band || 'none';
    diagnosisResult.innerHTML = `
      <div class="crop">${res.crop}</div>
      <div class="condition">${res.condition}</div>
      <span class="severity-badge ${severityClass}">${res.severity_band?.toUpperCase() || 'NONE'} SEVERITY</span>
    `;
    
    confidenceBars.innerHTML = res.top_k.map((k, i) => `
      <div class="confidence-bar">
        <div class="label">
          <span>${k.condition}</span>
          <span>${(k.probability * 100).toFixed(1)}%</span>
        </div>
        <div class="bar-bg">
          <div class="bar-fill" style="width: ${k.probability * 100}%; ${i === 0 ? 'background: var(--forest-800);' : ''}"></div>
        </div>
      </div>
    `).join('');
    
    metaRow.style.display = 'flex';
    inferenceChip.textContent = `Inference: ${res.inference_ms} ms`;
    PrivacyMonitor.imageBytesUploaded = 0;
    PrivacyMonitor.render();
    
  } catch (err) {
    diagnosisResult.innerHTML = `<p style="color: var(--severity-critical);">Error: ${err.message}</p>`;
  } finally {
    diagnosisResult.dataset.state = 'done';
  }
}

async function runFullDemo() {
  const peerSummary = document.getElementById('peerSummary');
  const hubResult = document.getElementById('hubResult');
  const agronomyResult = document.getElementById('agronomyResult');
  const coopResult = document.getElementById('coopResult');
  const outbreakResult = document.getElementById('outbreakResult');
  const consentCard = document.getElementById('consentCard');
  const consentPayload = document.getElementById('consentPayload');
  const piiStatus = document.getElementById('piiTestStatus');
  
  if (piiStatus) {
    piiStatus.hidden = true;
    piiStatus.classList.remove('pass', 'fail');
    piiStatus.textContent = '';
  }
  
  PrivacyMonitor.entries = [];
  PrivacyMonitor.imageBytesUploaded = 0;
  PrivacyMonitor.piiFieldsSent = 0;
  PrivacyMonitor.render();
  
  peerSummary.style.display = 'block';
  
  const demoArea = 2.5, demoGrid = 'AA-12', demoTreatmentType = 'organic';
  let demoCrop = 'potato';
  
  // Step 1: Run local diagnosis
  hubResult.textContent = 'Running...';
  
  try {
    // Use the currently selected sample so a 4-origin demo can be re-run for
    // another leaf (e.g. mosaic virus). Fall back to the cleanest sample.
    const sampleId = currentSampleId && currentSampleId !== 'uploaded'
      ? currentSampleId
      : 'apple_cedar_rust';
    const img = new Image();
    img.crossOrigin = 'anonymous';
    
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Failed to load sample'));
      img.src = `./assets/samples/${sampleId}.jpg`;
    });
    
    const canvas = document.getElementById('previewCanvas');
    canvas.width = 224; canvas.height = 224;
    canvas.getContext('2d').drawImage(img, 0, 0, 224, 224);
    document.getElementById('resultGrid').style.display = 'grid';
    
    const siteActions = await import('./site-actions.js');
    siteActions.setCurrentImage(canvas);
    
    const diagnosis = await App.page.diagnoseLeaf(canvas, sampleId);
    
    if (diagnosis.ok === false) {
      hubResult.textContent = 'Error';
      document.getElementById('hubDetail').textContent = diagnosis.reason;
      return;
    }
    
    await runDiagnosis(canvas, sampleId);
    
    const normalizedDiagnosis = normalizeDiagnosisLabel(diagnosis.condition);
    if (!normalizedDiagnosis) {
      throw new Error(`Unsupported diagnosis label: ${diagnosis.condition}`);
    }
    demoCrop = normalizedDiagnosis.crop;
    
    hubResult.textContent = diagnosis.condition;
    document.getElementById('hubDetail').textContent = `${(diagnosis.confidence * 100).toFixed(1)}% confidence • ${diagnosis.inference_ms}ms`;
    PrivacyMonitor.logCall('local', 'diagnose_leaf', 0);
    
    // Step 2: Call agronomy peer via OAW bridge
    agronomyResult.textContent = 'Calling...';
    
    const agronomyPayload = {
      condition: normalizedDiagnosis.condition,
      area_ha: demoArea,
      treatment_type: demoTreatmentType,
      plantvillage_label: diagnosis.condition
    };
    
    const agronomyData = await callPeerBridgeAction('agronomy', 'calculate_dosage', agronomyPayload);
    
    if (agronomyData.ok) {
      agronomyResult.textContent = `${agronomyData.dosage.total_liters}L ${demoTreatmentType}`;
      const dosageDetail = `${agronomyData.dosage.rate_l_per_ha} L/ha • ${agronomyData.dosage.pre_harvest_interval_days}d PHI`;
      document.getElementById('agronomyDetail').textContent = agronomyData.note
        ? `${dosageDetail} • ${agronomyData.note}`
        : dosageDetail;
    } else {
      agronomyResult.textContent = 'Error';
      document.getElementById('agronomyDetail').textContent = agronomyData.reason || 'Failed';
    }
    
    // Step 3: Call co-op peer via OAW bridge
    coopResult.textContent = 'Calling...';
    
    const treatmentId = agronomyData?.treatment_id || `${demoCrop}_late_blight`;
    const coopPayload = { treatment_id: treatmentId, packs: Math.ceil(demoArea) };
    
    const coopData = await callPeerBridgeAction('coop', 'check_stock', coopPayload);
    
    if (coopData.ok !== false) {
      if (coopData.sprayable === false) {
        coopResult.textContent = 'No spray required';
        document.getElementById('coopDetail').textContent = coopData.advisory || 'No chemical treatment available';
      } else {
        coopResult.textContent = `${coopData.requested_packs} packs • ${coopData.total_formatted}`;
        document.getElementById('coopDetail').textContent = `${coopData.available_packs} in stock • ${coopData.unit_price_formatted}/pack`;
      }
    } else {
      coopResult.textContent = 'Error';
      document.getElementById('coopDetail').textContent = coopData.reason || 'Failed';
    }
    
    // Step 4: Call outbreak peer via OAW bridge
    outbreakResult.textContent = 'Calling...';
    
    const outbreakPayload = { grid_code: demoGrid, crop: demoCrop };
    
    const outbreakData = await callPeerBridgeAction('outbreak', 'check_advisories', outbreakPayload);
    
    if (outbreakData.ok !== false && outbreakData.advisories) {
      outbreakResult.textContent = outbreakData.advisories.length > 0 
        ? `${outbreakData.advisories.length} alert(s)` 
        : 'No alerts';
      document.getElementById('outbreakDetail').textContent = `Grid ${demoGrid}`;
    } else {
      outbreakResult.textContent = 'No alerts';
      document.getElementById('outbreakDetail').textContent = `Grid ${demoGrid}`;
    }
    
    // Show consent card (anonymous token, no personal identity fields).
    // Viral / healthy / non-sprayable treatments need no co-op hold.
    const needsReservation = coopData.ok !== false && coopData.sprayable !== false;
    const reservePayload = needsReservation ? {
      treatment_id: treatmentId,
      packs: Math.ceil(demoArea),
      pickup_token: createPickupToken(),
      pickup_location: 'MAIN'
    } : null;
    
    const signalPayload = {
      grid_code: demoGrid,
      crop: normalizedDiagnosis.crop,
      condition: normalizedDiagnosis.condition
    };
    if (diagnosis.severity_band && diagnosis.severity_band !== 'none') {
      signalPayload.severity_band = diagnosis.severity_band;
    }
    
    const consentPreview = {};
    if (reservePayload) consentPreview.reserve_pickup = reservePayload;
    consentPreview.submit_anonymous_signal = signalPayload;
    consentPayload.textContent = JSON.stringify(consentPreview, null, 2);
    
    consentCard.style.display = 'block';
    
    // Consent button handlers
    document.getElementById('confirmConsentBtn').onclick = async () => {
      // Open each popup synchronously in its step to avoid popup blockers.
      let coopPopup, outbreakPopup;
      
      try {
        if (reservePayload) {
          // Open coop popup first
          coopPopup = window.open(
            PEER_ORIGINS.coop + '/bridge/action-bridge.html',
            '_blank',
            'popup,width=700,height=650'
          );
          if (!coopPopup) {
            document.getElementById('coopDetail').textContent = 'Allow popups for this site, then try again.';
            return;
          }
          
          // Execute reserve_pickup via popup bridge
          const reserveData = await callPeerBridgeAction('coop', 'reserve_pickup', reservePayload, {
            effect: 'write',
            popupWindow: coopPopup
          });
          
          if (reserveData.ok) {
            coopResult.textContent = `Hold: ${reserveData.hold_code}`;
            const expiresAt = new Date(Date.now() + reserveData.expires_in_hours * 60 * 60 * 1000);
            document.getElementById('coopDetail').textContent = `Valid until ${expiresAt.toLocaleTimeString()}`;
          } else {
            coopResult.textContent = 'Reservation failed';
            document.getElementById('coopDetail').textContent = reserveData.reason || 'Error';
            consentCard.style.display = 'block'; // Keep visible on error
            return;
          }
        }
        
        // Open outbreak popup
        outbreakPopup = window.open(
          PEER_ORIGINS.outbreak + '/bridge/action-bridge.html',
          '_blank',
          'popup,width=700,height=650'
        );
        if (!outbreakPopup) {
          document.getElementById('outbreakDetail').textContent = 'Allow popups for this site, then try again.';
          return;
        }
        
        // Execute submit_anonymous_signal via popup bridge
        const signalData = await callPeerBridgeAction('outbreak', 'submit_anonymous_signal', signalPayload, {
          effect: 'write',
          popupWindow: outbreakPopup
        });
        
        if (signalData.ok) {
          outbreakResult.textContent = 'Signal recorded';
          document.getElementById('outbreakDetail').textContent = `ID: ${signalData.signal_id}`;
        } else {
          outbreakResult.textContent = 'Signal failed';
          document.getElementById('outbreakDetail').textContent = signalData.reason || 'Error';
          consentCard.style.display = 'block'; // Keep visible on error
          return;
        }
        
        // Success - hide consent card
        consentCard.style.display = 'none';
        
      } catch (err) {
        console.error('Consent execution error:', err);
        // Show error but keep consent card visible
        if (err.message.includes('declined') || err.message.includes('cancelled')) {
          document.getElementById('coopDetail').textContent = 'User declined';
          document.getElementById('outbreakDetail').textContent = 'User declined';
        } else {
          document.getElementById('coopDetail').textContent = err.message;
        }
        // Keep consent card visible on error
      }
    };
    
    document.getElementById('cancelConsentBtn').onclick = () => {
      consentCard.style.display = 'none';
    };
    
    // Test PII rejection
    document.getElementById('testPiiBtn').onclick = async () => {
      const piiFields = ['phone', 'gps_coordinates'];
      const piiPayload = {
        grid_code: demoGrid,
        crop: demoCrop,
        condition: normalizedDiagnosis.condition,
        phone: '+1-555-FAKE',  // PII - should be rejected
        gps_coordinates: '40.7128,-74.0060'  // PII - should be rejected
      };
      
      // Write actions are reviewed on the owning origin, so open the popup
      // synchronously in the click handler.
      const piiPopup = window.open(
        PEER_ORIGINS.outbreak + '/bridge/action-bridge.html',
        '_blank',
        'popup,width=700,height=650'
      );
      if (!piiPopup) {
        showPiiStatus('fail', [
          'PII Rejection Test not run',
          `Attempted tainted fields: ${piiFields.join(', ')}`,
          'Allow popups for this site, then try again.'
        ]);
        return;
      }
      
      const piiLedgerIndex = PrivacyMonitor.entries.length;
      try {
        const signalData = await callPeerBridgeAction('outbreak', 'submit_anonymous_signal', piiPayload, {
          effect: 'write',
          popupWindow: piiPopup
        });
        
        if (signalData.ok === false) {
          PrivacyMonitor.markBlocked(piiLedgerIndex, 'PII Rejected');
          showPiiStatus('pass', [
            'PII Rejection Test PASSED',
            `Attempted tainted fields: ${piiFields.join(', ')}`,
            `Outbreak-peer response: ${signalData.reason}`
          ]);
        } else {
          showPiiStatus('fail', [
            'PII Rejection Test FAILED',
            `Attempted tainted fields: ${piiFields.join(', ')}`,
            'Outbreak-peer response: PII was accepted'
          ]);
        }
      } catch (err) {
        // Schema validation rejects unknown fields before the action runs.
        if (err.message.includes('Unexpected arguments') || err.message.includes('phone') || err.message.includes('gps')) {
          PrivacyMonitor.markBlocked(piiLedgerIndex, 'PII Rejected');
          showPiiStatus('pass', [
            'PII Rejection Test PASSED',
            `Attempted tainted fields: ${piiFields.join(', ')}`,
            `Outbreak-peer response: ${err.message}`
          ]);
        } else {
          showPiiStatus('fail', [
            'PII Rejection Test error',
            `Attempted tainted fields: ${piiFields.join(', ')}`,
            `Response: ${err.message}`
          ]);
        }
      }
    };
    
  } catch (err) {
    hubResult.textContent = 'Error';
    document.getElementById('hubDetail').textContent = err.message;
    console.error('Demo error:', err);
  }
}
