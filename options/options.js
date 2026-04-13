// Lyve Recorder — Options Page Controller

const elements = {
  captureSource: document.getElementById('capture-source'),
  countdown: document.getElementById('countdown'),
  micToggle: document.getElementById('mic-toggle'),
  tabAudioToggle: document.getElementById('tab-audio-toggle'),
  webcamToggle: document.getElementById('webcam-toggle'),
  webcamOptions: document.getElementById('webcam-options'),
  webcamBg: document.getElementById('webcam-bg'),
  imageUploadGroup: document.getElementById('image-upload-group'),
  bgImageUpload: document.getElementById('bg-image-upload'),
  uploadArea: document.getElementById('upload-area'),
  uploadPlaceholder: document.getElementById('upload-placeholder'),
  bgPreview: document.getElementById('bg-preview'),
  webcamPosition: document.getElementById('webcam-position'),
  testWebcamBtn: document.getElementById('test-webcam-btn'),
  webcamPreview: document.getElementById('webcam-preview'),
  saveStatus: document.getElementById('save-status'),
};

let webcamStream = null;
let hasCamera = true;
let hasMicrophone = true;

// ── Init ──────────────────────────────────────────────

async function init() {
  await detectAvailableDevices();

  const settings = await sendMessage({ type: 'GET_SETTINGS' });
  if (settings) {
    applySettings(settings);
  }

  // Disable controls for missing devices
  if (!hasCamera) {
    disableToggle(elements.webcamToggle, 'No camera detected');
    setToggle(elements.webcamToggle, false);
    toggleWebcamOptions(false);
    elements.testWebcamBtn.disabled = true;
    elements.testWebcamBtn.style.opacity = '0.4';
    elements.testWebcamBtn.style.cursor = 'not-allowed';
  }
  if (!hasMicrophone) {
    disableToggle(elements.micToggle, 'No microphone detected');
    setToggle(elements.micToggle, false);
  }

  bindEvents();
}

// ── Device Detection ──────────────────────────────────

async function detectAvailableDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    hasMicrophone = devices.some(d => d.kind === 'audioinput');
    hasCamera = devices.some(d => d.kind === 'videoinput');
  } catch (e) {
    console.warn('Lyve: Could not enumerate devices', e);
  }
}

function disableToggle(btn, tooltip) {
  btn.disabled = true;
  btn.style.opacity = '0.35';
  btn.style.cursor = 'not-allowed';
  btn.title = tooltip;
  const row = btn.closest('.toggle-row');
  if (row) {
    const hint = row.querySelector('.hint');
    if (hint) hint.textContent = tooltip;
  }
}

function applySettings(s) {
  elements.captureSource.value = s.captureSource || 'tab';
  elements.countdown.value = s.countdownSeconds ?? 3;
  setToggle(elements.micToggle, s.microphone !== false);
  setToggle(elements.tabAudioToggle, s.tabAudio !== false);
  setToggle(elements.webcamToggle, s.webcamOverlay === true);
  elements.webcamBg.value = s.webcamBackground || 'none';
  elements.webcamPosition.value = s.webcamPosition || 'bottom-right';

  toggleWebcamOptions(s.webcamOverlay === true);
  toggleImageUpload(s.webcamBackground === 'image');

  if (s.webcamBgImage) {
    elements.bgPreview.src = s.webcamBgImage;
    elements.bgPreview.classList.remove('hidden');
    elements.uploadPlaceholder.classList.add('hidden');
  }
}

// ── Events ────────────────────────────────────────────

function bindEvents() {
  // Selects
  elements.captureSource.addEventListener('change', autoSave);
  elements.countdown.addEventListener('change', autoSave);
  elements.webcamBg.addEventListener('change', () => {
    toggleImageUpload(elements.webcamBg.value === 'image');
    autoSave();
  });
  elements.webcamPosition.addEventListener('change', autoSave);

  // Toggles
  elements.micToggle.addEventListener('click', () => {
    if (!hasMicrophone) return;
    toggleButton(elements.micToggle);
    autoSave();
  });
  elements.tabAudioToggle.addEventListener('click', () => {
    toggleButton(elements.tabAudioToggle);
    autoSave();
  });
  elements.webcamToggle.addEventListener('click', () => {
    if (!hasCamera) return;
    const active = toggleButton(elements.webcamToggle);
    toggleWebcamOptions(active);
    autoSave();
  });

  // Image upload
  elements.uploadArea.addEventListener('click', () => {
    elements.bgImageUpload.click();
  });

  elements.bgImageUpload.addEventListener('change', handleImageUpload);

  elements.uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    elements.uploadArea.style.borderColor = '#FF4757';
  });

  elements.uploadArea.addEventListener('dragleave', () => {
    elements.uploadArea.style.borderColor = '';
  });

  elements.uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    elements.uploadArea.style.borderColor = '';
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      processImageFile(file);
    }
  });

  // Test webcam
  elements.testWebcamBtn.addEventListener('click', testWebcam);
}

// ── Image Upload ──────────────────────────────────────

function handleImageUpload(e) {
  const file = e.target.files[0];
  if (file) {
    processImageFile(file);
  }
}

function processImageFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = e.target.result;
    elements.bgPreview.src = dataUrl;
    elements.bgPreview.classList.remove('hidden');
    elements.uploadPlaceholder.classList.add('hidden');
    autoSave();
  };
  reader.readAsDataURL(file);
}

// ── Webcam Preview ────────────────────────────────────

async function testWebcam() {
  // Stop existing stream
  if (webcamStream) {
    webcamStream.getTracks().forEach(t => t.stop());
    webcamStream = null;
  }

  try {
    webcamStream = await navigator.mediaDevices.getUserMedia({ video: true });
    elements.webcamPreview.innerHTML = '';
    const video = document.createElement('video');
    video.srcObject = webcamStream;
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    elements.webcamPreview.appendChild(video);
    elements.testWebcamBtn.textContent = 'Stop Preview';
    elements.testWebcamBtn.onclick = stopWebcamPreview;
  } catch (err) {
    elements.webcamPreview.innerHTML = '<p class="hint" style="color: #FF4757;">Camera access denied. Please allow in browser settings.</p>';
  }
}

function stopWebcamPreview() {
  if (webcamStream) {
    webcamStream.getTracks().forEach(t => t.stop());
    webcamStream = null;
  }
  elements.webcamPreview.innerHTML = '<p class="hint">Click "Test Webcam" to see a preview</p>';
  elements.testWebcamBtn.textContent = 'Test Webcam';
  elements.testWebcamBtn.onclick = testWebcam;
}

// ── Settings ──────────────────────────────────────────

function getCurrentSettings() {
  return {
    captureSource: elements.captureSource.value,
    countdownSeconds: parseInt(elements.countdown.value),
    microphone: elements.micToggle.dataset.active === 'true',
    tabAudio: elements.tabAudioToggle.dataset.active === 'true',
    webcamOverlay: elements.webcamToggle.dataset.active === 'true',
    webcamBackground: elements.webcamBg.value,
    webcamBgImage: elements.bgPreview.src || '',
    webcamPosition: elements.webcamPosition.value,
  };
}

let saveTimeout = null;
function autoSave() {
  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(async () => {
    const settings = getCurrentSettings();
    await sendMessage({ type: 'SAVE_SETTINGS', settings });
    showSaveStatus();
  }, 300);
}

function showSaveStatus() {
  elements.saveStatus.classList.add('visible');
  setTimeout(() => {
    elements.saveStatus.classList.remove('visible');
  }, 2000);
}

// ── Toggle Helpers ────────────────────────────────────

function toggleButton(btn) {
  const active = btn.dataset.active !== 'true';
  setToggle(btn, active);
  return active;
}

function setToggle(btn, active) {
  btn.dataset.active = active;
  btn.classList.toggle('active', active);
  btn.querySelector('.toggle-label').textContent = active ? 'ON' : 'OFF';
}

function toggleWebcamOptions(show) {
  elements.webcamOptions.classList.toggle('hidden', !show);
}

function toggleImageUpload(show) {
  elements.imageUploadGroup.classList.toggle('hidden', !show);
}

// ── Messaging ─────────────────────────────────────────

function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('Lyve: Message error:', chrome.runtime.lastError.message);
          resolve(null);
          return;
        }
        resolve(response);
      });
    } catch (err) {
      console.warn('Lyve: sendMessage failed:', err);
      resolve(null);
    }
  });
}

// ── Cleanup ───────────────────────────────────────────
window.addEventListener('beforeunload', () => {
  if (webcamStream) {
    webcamStream.getTracks().forEach(t => t.stop());
  }
});

// ── Start ─────────────────────────────────────────────
init();
