// Lyve Recorder — Popup Controller

const elements = {
  captureSource: document.getElementById('capture-source'),
  micToggle: document.getElementById('mic-toggle'),
  tabAudioToggle: document.getElementById('tab-audio-toggle'),
  webcamToggle: document.getElementById('webcam-toggle'),
  webcamOptions: document.getElementById('webcam-options'),
  webcamBg: document.getElementById('webcam-bg'),
  recordBtn: document.getElementById('record-btn'),
  stopBtn: document.getElementById('stop-btn'),
  pauseBtn: document.getElementById('pause-btn'),
  timer: document.getElementById('timer'),
  openOptions: document.getElementById('open-options'),
  permissionBanner: document.getElementById('permission-banner'),
  permissionText: document.getElementById('permission-text'),
  grantPermissionBtn: document.getElementById('grant-permission-btn'),
};

let timerInterval = null;
let recordingStartTime = null;
let hasCamera = true;
let hasMicrophone = true;

// ── Init ──────────────────────────────────────────────

async function init() {
  // Detect available devices
  await detectDevices();

  const settings = await sendMessage({ type: 'GET_SETTINGS' });
  const state = await sendMessage({ type: 'GET_STATE' });

  if (settings) {
    elements.captureSource.value = settings.captureSource || 'tab';
    setToggle(elements.micToggle, hasMicrophone ? settings.microphone !== false : false);
    setToggle(elements.tabAudioToggle, settings.tabAudio !== false);
    setToggle(elements.webcamToggle, hasCamera ? settings.webcamOverlay === true : false);
    elements.webcamBg.value = settings.webcamBackground || 'none';
    toggleWebcamOptions(hasCamera && settings.webcamOverlay === true);
  }

  // Disable toggles for missing devices
  if (!hasCamera) {
    disableToggle(elements.webcamToggle, 'No camera detected');
    toggleWebcamOptions(false);
  }
  if (!hasMicrophone) {
    disableToggle(elements.micToggle, 'No microphone detected');
  }

  if (state && state.isRecording) {
    showRecordingUI(state);
  }

  // Check permissions on popup open (only for available devices)
  await checkPermissionsOnOpen();

  bindEvents();
}

// ── Device Detection ──────────────────────────────────

async function detectDevices() {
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
  // Also dim the parent row label
  const row = btn.closest('.setting-row');
  if (row) {
    const label = row.querySelector('label');
    if (label) label.style.opacity = '0.5';
  }
}

// ── Permission Check on Open ──────────────────────────

async function checkPermissionsOnOpen() {
  // Only check permissions for devices that actually exist
  const permsToCheck = [];
  if (hasMicrophone) permsToCheck.push('microphone');
  if (hasCamera) permsToCheck.push('camera');

  // If no devices at all, just inform and move on
  if (permsToCheck.length === 0) {
    showPermissionBanner('No microphone or camera detected. You can still record your screen and tab audio.');
    return;
  }

  const denied = [];
  const notGranted = [];

  for (const perm of permsToCheck) {
    try {
      const status = await navigator.permissions.query({ name: perm });
      if (status.state === 'denied') {
        denied.push(perm);
      } else if (status.state === 'prompt') {
        notGranted.push(perm);
      }
    } catch (e) {
      notGranted.push(perm);
    }
  }

  if (denied.length > 0) {
    const names = denied.map(p => p === 'microphone' ? 'Microphone' : 'Camera').join(' and ');
    showPermissionBanner(
      `${names} access is blocked. Click below to open the permissions page and grant access.`
    );
  } else if (notGranted.length > 0) {
    const names = notGranted.map(p => p === 'microphone' ? 'Microphone' : 'Camera').join(' and ');
    showPermissionBanner(
      `${names} permission not yet granted. Click below to set up permissions before recording.`
    );
  } else {
    hidePermissionBanner();
  }
}

// ── Event Binding ─────────────────────────────────────

function bindEvents() {
  // Toggle buttons
  elements.micToggle.addEventListener('click', () => {
    if (!hasMicrophone) return;
    toggleButton(elements.micToggle);
    saveCurrentSettings();
  });

  elements.tabAudioToggle.addEventListener('click', () => {
    toggleButton(elements.tabAudioToggle);
    saveCurrentSettings();
  });

  elements.webcamToggle.addEventListener('click', () => {
    if (!hasCamera) return; // No camera — toggle stays disabled
    const active = toggleButton(elements.webcamToggle);
    toggleWebcamOptions(active);
    saveCurrentSettings();
  });

  elements.captureSource.addEventListener('change', saveCurrentSettings);
  elements.webcamBg.addEventListener('change', saveCurrentSettings);

  // Record
  elements.recordBtn.addEventListener('click', startRecording);
  elements.stopBtn.addEventListener('click', stopRecording);
  elements.pauseBtn.addEventListener('click', pauseRecording);

  // Options page
  elements.openOptions.addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  // Permission grant — opens a dedicated tab where getUserMedia works
  elements.grantPermissionBtn.addEventListener('click', openPermissionsPage);
}

// ── Recording ─────────────────────────────────────────

async function startRecording() {
  const settings = getCurrentSettings();

  // Check if needed permissions are granted before starting
  const permissionsNeeded = [];
  if (settings.microphone) permissionsNeeded.push('microphone');
  if (settings.webcamOverlay) permissionsNeeded.push('camera');

  for (const perm of permissionsNeeded) {
    try {
      const status = await navigator.permissions.query({ name: perm });
      if (status.state !== 'granted') {
        const name = perm === 'camera' ? 'Camera' : 'Microphone';
        showPermissionBanner(
          `${name} access is required. Click below to grant permission first.`
        );
        return;
      }
    } catch (e) {
      // Can't check — try to proceed anyway, content script will handle the request
    }
  }

  hidePermissionBanner();

  // Save settings before recording
  await saveCurrentSettings();

  // Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  // Ensure content script is injected (won't duplicate if already there)
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js'],
    });
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['content/content.css'],
    });
  } catch (err) {
    console.warn('Lyve: Could not inject content script', err);
    // May fail on chrome:// pages — show error
    showPermissionBanner('Cannot record this page. Try a regular website tab.');
    return;
  }

  // Small delay to let content script initialize
  await new Promise(r => setTimeout(r, 100));

  // Send start message to content script
  try {
    await chrome.tabs.sendMessage(tab.id, {
      type: 'INIT_RECORDING',
      settings: settings,
      tabId: tab.id,
    });
  } catch (err) {
    console.error('Lyve: Failed to send message to content script', err);
    showPermissionBanner('Failed to start recording. Try refreshing the page.');
    return;
  }

  // Update state
  await sendMessage({
    type: 'START_RECORDING',
    tabId: tab.id,
    settings: settings,
  });

  showRecordingUI({ startTime: Date.now(), isPaused: false });
}

async function stopRecording() {
  const state = await sendMessage({ type: 'GET_STATE' });
  if (state && state.tabId) {
    await chrome.tabs.sendMessage(state.tabId, { type: 'STOP_RECORDING' });
  }
  await sendMessage({ type: 'STOP_RECORDING' });
  showIdleUI();
}

async function pauseRecording() {
  const result = await sendMessage({ type: 'PAUSE_RECORDING' });
  if (result) {
    elements.pauseBtn.querySelector('.pause-icon').style.opacity = result.isPaused ? '0.5' : '1';
    const label = result.isPaused ? 'Resume' : 'Pause';
    elements.pauseBtn.innerHTML = `<span class="pause-icon"></span>${label}`;
  }
}

// ── UI State ──────────────────────────────────────────

function showRecordingUI(state) {
  elements.recordBtn.classList.add('hidden');
  elements.stopBtn.classList.remove('hidden');
  elements.pauseBtn.classList.remove('hidden');
  elements.timer.classList.remove('hidden');

  recordingStartTime = state.startTime || Date.now();
  startTimer();
}

function showIdleUI() {
  elements.recordBtn.classList.remove('hidden');
  elements.stopBtn.classList.add('hidden');
  elements.pauseBtn.classList.add('hidden');
  elements.timer.classList.add('hidden');
  stopTimer();
}

function startTimer() {
  stopTimer();
  timerInterval = setInterval(() => {
    const elapsed = Date.now() - recordingStartTime;
    const mins = Math.floor(elapsed / 60000).toString().padStart(2, '0');
    const secs = Math.floor((elapsed % 60000) / 1000).toString().padStart(2, '0');
    elements.timer.textContent = `${mins}:${secs}`;
  }, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  elements.timer.textContent = '00:00';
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

// ── Settings ──────────────────────────────────────────

function getCurrentSettings() {
  return {
    captureSource: elements.captureSource.value,
    microphone: elements.micToggle.dataset.active === 'true',
    tabAudio: elements.tabAudioToggle.dataset.active === 'true',
    webcamOverlay: elements.webcamToggle.dataset.active === 'true',
    webcamBackground: elements.webcamBg.value,
    countdownSeconds: 3,
  };
}

async function saveCurrentSettings() {
  const settings = getCurrentSettings();
  await sendMessage({ type: 'SAVE_SETTINGS', settings });
}

// ── Permissions ───────────────────────────────────────

function showPermissionBanner(text) {
  elements.permissionBanner.classList.remove('hidden');
  elements.permissionText.textContent = text;
}

function hidePermissionBanner() {
  elements.permissionBanner.classList.add('hidden');
}

function openPermissionsPage() {
  // Open the permissions page in a new tab — popups can't do getUserMedia reliably
  chrome.tabs.create({
    url: chrome.runtime.getURL('permissions/permissions.html'),
  });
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

// ── Start ─────────────────────────────────────────────
init();
