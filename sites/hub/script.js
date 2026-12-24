// Page script for FieldSense Hub
// Exports App.page for site-actions.js

// Peer origins (4 distinct loopback hostnames for cookie isolation)
const PEER_ORIGINS = {
  agronomy: 'http://127.0.0.1:4102',
  coop: 'http://127.0.0.2:4103',
  outbreak: 'http://127.0.0.3:4104'
};

class App {
  static page = {
    version: 1,
    
    getState() {
      return {
        today: new Date().toISOString().split('T')[0],
        version: this.version,
        partner_links: {
          agronomy_peer: PEER_ORIGINS.agronomy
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
    const entry = { time: new Date(), origin, action, bytes: outboundBytes, direction };
    this.entries.push(entry);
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
      <div class="ledger-entry">
        <span class="time">${this.formatTime(e.time)}</span>
        <span class="origin">${e.origin.replace(/^https?:\/\//, '').split(':')[0]}</span>
        <span class="action">${e.action}</span>
        <span class="bytes">${this.formatBytes(e.bytes)}</span>
      </div>
    `).join('');
  }
};

// Override fetch to monitor cross-origin calls
const originalFetch = window.fetch;
window.fetch = async function(...args) {
  const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || 'unknown';
  const options = args[1] || {};
  
  let outboundBytes = 0;
  if (options.body) {
    if (typeof options.body === 'string') {
      outboundBytes = new Blob([options.body]).size;
    } else if (options.body instanceof ArrayBuffer) {
      outboundBytes = options.body.byteLength;
    }
  }
  
  const isPeerCall = Object.values(PEER_ORIGINS).some(origin => url.startsWith(origin));
  if (isPeerCall) {
    const originName = Object.entries(PEER_ORIGINS).find(([_, o]) => url.startsWith(o))?.[0] || 'peer';
    const actionMatch = url.match(/action=([a-z_]+)/);
    const action = actionMatch ? actionMatch[1] : url.split('/').pop().split('?')[0];
    PrivacyMonitor.logCall(PEER_ORIGINS[originName] || url, action, outboundBytes);
  }
  
  return originalFetch.apply(this, args);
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
  
  PrivacyMonitor.render();
  
  // Sample card selection
  document.querySelectorAll('.sample-card').forEach(card => {
    card.addEventListener('click', async () => {
      if (selectedSampleCard) selectedSampleCard.classList.remove('selected');
      card.classList.add('selected');
      selectedSampleCard = card;
      currentSampleId = card.dataset.sample;
      
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        previewCanvas.width = 224;
        previewCanvas.height = 224;
        const ctx = previewCanvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 224, 224);
        currentCanvas = previewCanvas;
        resultGrid.style.display = 'grid';
        runDiagnosisBtn.disabled = false;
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
  
  PrivacyMonitor.entries = [];
  PrivacyMonitor.imageBytesUploaded = 0;
  PrivacyMonitor.piiFieldsSent = 0;
  PrivacyMonitor.render();
  
  peerSummary.style.display = 'block';
  
  const demoArea = 2.5, demoGrid = 'AA-12', demoCrop = 'potato', demoTreatmentType = 'organic';
  
  // Step 1: Run local diagnosis
  hubResult.textContent = 'Running...';
  
  try {
    const sampleId = 'potato_late_blight';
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
    
    hubResult.textContent = diagnosis.condition;
    document.getElementById('hubDetail').textContent = `${diagnosis.confidence * 100}% confidence • ${diagnosis.inference_ms}ms`;
    PrivacyMonitor.logCall('local', 'diagnose_leaf', 0);
    
    // Step 2: Call agronomy peer
    agronomyResult.textContent = 'Calling...';
    
    const agronomyUrl = `${PEER_ORIGINS.agronomy}/agronomy_peer/bridge/action-bridge.html?action=calculate_dosage`;
    const agronomyPayload = {
      condition: diagnosis.condition.toLowerCase().replace(/ /g, '_'),
      area_ha: demoArea,
      treatment_type: demoTreatmentType,
      plantvillage_label: diagnosis.condition
    };
    
    const agronomyResp = await fetch(agronomyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(agronomyPayload)
    });
    const agronomyData = await agronomyResp.json();
    
    if (agronomyData.ok) {
      agronomyResult.textContent = `${agronomyData.dosage.total_liters}L ${demoTreatmentType}`;
      document.getElementById('agronomyDetail').textContent = `${agronomyData.dosage.rate_l_per_ha} L/ha • ${agronomyData.dosage.pre_harvest_interval_days}d PHI`;
    } else {
      agronomyResult.textContent = 'Error';
      document.getElementById('agronomyDetail').textContent = agronomyData.reason || 'Failed';
    }
    
    // Step 3: Call co-op peer
    coopResult.textContent = 'Calling...';
    
    const treatmentId = agronomyData?.treatment_id || `${demoCrop}_late_blight`;
    const coopUrl = `${PEER_ORIGINS.coop}/coop_peer/bridge/action-bridge.html?action=check_stock`;
    const coopPayload = { treatment_id: treatmentId, packs: Math.ceil(demoArea) };
    
    const coopResp = await fetch(coopUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(coopPayload)
    });
    const coopData = await coopResp.json();
    
    if (coopData.ok !== false) {
      const totalRupees = (coopData.price_paise * coopData.packs) / 100;
      coopResult.textContent = `${coopData.stock} packs • ₹${totalRupees}`;
      document.getElementById('coopDetail').textContent = `${coopData.availability} • ₹${coopData.price_paise / 100}/pack`;
    } else {
      coopResult.textContent = 'Error';
      document.getElementById('coopDetail').textContent = coopData.reason || 'Failed';
    }
    
    // Step 4: Call outbreak peer
    outbreakResult.textContent = 'Calling...';
    
    const outbreakUrl = `${PEER_ORIGINS.outbreak}/outbreak_peer/bridge/action-bridge.html?action=check_advisories`;
    const outbreakPayload = { grid_code: demoGrid, crop: demoCrop };
    
    const outbreakResp = await fetch(outbreakUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(outbreakPayload)
    });
    const outbreakData = await outbreakResp.json();
    
    if (outbreakData.ok !== false && outbreakData.advisories) {
      outbreakResult.textContent = outbreakData.advisories.length > 0 
        ? `${outbreakData.advisories.length} alert(s)` 
        : 'No alerts';
      document.getElementById('outbreakDetail').textContent = `Grid ${demoGrid}`;
    } else {
      outbreakResult.textContent = 'No alerts';
      document.getElementById('outbreakDetail').textContent = `Grid ${demoGrid}`;
    }
    
    // Show consent card
    const reservePayload = {
      treatment_id: treatmentId,
      packs: Math.ceil(demoArea),
      farmer_name: 'Demo Farmer',
      pickup_location: 'MAIN'
    };
    
    const signalPayload = {
      grid_code: demoGrid,
      crop: demoCrop,
      condition: diagnosis.condition.toLowerCase(),
      severity_band: diagnosis.severity_band
    };
    
    consentPayload.textContent = JSON.stringify({
      reserve_pickup: reservePayload,
      submit_anonymous_signal: signalPayload
    }, null, 2);
    
    consentCard.style.display = 'block';
    
    // Consent button handlers
    document.getElementById('confirmConsentBtn').onclick = async () => {
      // Execute reserve_pickup
      const reserveUrl = `${PEER_ORIGINS.coop}/coop_peer/bridge/action-bridge.html?action=reserve_pickup`;
      const reserveResp = await fetch(reserveUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reservePayload)
      });
      const reserveData = await reserveResp.json();
      
      if (reserveData.ok) {
        coopResult.textContent = `Hold: ${reserveData.hold_code}`;
        document.getElementById('coopDetail').textContent = `Valid until ${new Date(reserveData.valid_until).toLocaleTimeString()}`;
      }
      
      // Execute submit_anonymous_signal
      const signalUrl = `${PEER_ORIGINS.outbreak}/outbreak_peer/bridge/action-bridge.html?action=submit_anonymous_signal`;
      const signalResp = await fetch(signalUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(signalPayload)
      });
      const signalData = await signalResp.json();
      
      if (signalData.ok) {
        outbreakResult.textContent = 'Signal recorded';
        document.getElementById('outbreakDetail').textContent = `ID: ${signalData.signal_id}`;
      }
      
      consentCard.style.display = 'none';
    };
    
    document.getElementById('cancelConsentBtn').onclick = () => {
      consentCard.style.display = 'none';
    };
    
    // Test PII rejection
    document.getElementById('testPiiBtn').onclick = async () => {
      const piiPayload = {
        grid_code: demoGrid,
        crop: demoCrop,
        condition: diagnosis.condition.toLowerCase(),
        severity_band: diagnosis.severity_band,
        phone: '+1-555-FAKE',  // PII - should be rejected
        gps_coordinates: '40.7128,-74.0060'  // PII - should be rejected
      };
      
      const signalUrl = `${PEER_ORIGINS.outbreak}/outbreak_peer/bridge/action-bridge.html?action=submit_anonymous_signal`;
      const signalResp = await fetch(signalUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(piiPayload)
      });
      const signalData = await signalResp.json();
      
      if (signalData.ok === false) {
        alert(`PII Rejection Test PASSED:\n${signalData.reason}`);
      } else {
        alert('PII Rejection Test FAILED: PII was accepted');
      }
    };
    
  } catch (err) {
    hubResult.textContent = 'Error';
    document.getElementById('hubDetail').textContent = err.message;
    console.error('Demo error:', err);
  }
}
