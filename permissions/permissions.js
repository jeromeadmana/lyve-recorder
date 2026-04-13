// Lyve Recorder — Permissions Page
// Runs in a full tab context where getUserMedia actually works

const grantBtn = document.getElementById('grant-btn');
const allDone = document.getElementById('all-done');
const retryHint = document.getElementById('retry-hint');

const permStates = {
  microphone: 'pending',
  camera: 'pending',
};

let hasCamera = true;
let hasMicrophone = true;

// Detect available devices first
async function detectDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    hasMicrophone = devices.some(d => d.kind === 'audioinput');
    hasCamera = devices.some(d => d.kind === 'videoinput');
  } catch (e) {
    console.warn('Lyve: Could not enumerate devices', e);
  }
}

// Check current permission status on load
async function checkPermissions() {
  await detectDevices();

  // Handle missing camera
  if (!hasCamera) {
    permStates.camera = 'unavailable';
    updatePermUI('camera', 'unavailable');
  }

  // Handle missing microphone
  if (!hasMicrophone) {
    permStates.microphone = 'unavailable';
    updatePermUI('microphone', 'unavailable');
  }

  // Check permissions for available devices
  for (const perm of ['microphone', 'camera']) {
    if (permStates[perm] === 'unavailable') continue;

    try {
      const status = await navigator.permissions.query({ name: perm });
      permStates[perm] = status.state;
      updatePermUI(perm, status.state);

      status.addEventListener('change', () => {
        permStates[perm] = status.state;
        updatePermUI(perm, status.state);
        checkAllDone();
      });
    } catch (e) {
      permStates[perm] = 'prompt';
      updatePermUI(perm, 'prompt');
    }
  }

  checkAllDone();
}

function updatePermUI(perm, state) {
  const el = perm === 'microphone' ? 'perm-mic' : 'perm-camera';
  const iconEl = perm === 'microphone' ? 'mic-icon' : 'camera-icon';
  const li = document.getElementById(el);
  const icon = document.getElementById(iconEl);

  li.className = '';
  icon.className = 'status-icon';

  if (state === 'granted') {
    li.classList.add('granted');
    icon.classList.add('granted');
    icon.textContent = '\u2713';
  } else if (state === 'unavailable') {
    li.classList.add('unavailable');
    icon.classList.add('unavailable');
    icon.textContent = '\u2014';
    // Add "not detected" label
    const nameEl = li.querySelector('.perm-name');
    const descEl = li.querySelector('.perm-desc');
    if (nameEl) nameEl.style.color = '#666';
    if (descEl) descEl.textContent = 'No device detected — skipped';
  } else if (state === 'denied') {
    li.classList.add('denied');
    icon.classList.add('denied');
    icon.textContent = '\u2717';
  } else {
    icon.classList.add('pending');
    icon.textContent = '?';
  }
}

function checkAllDone() {
  // "Done" = all available devices are granted, unavailable ones are skipped
  const micOk = permStates.microphone === 'granted' || permStates.microphone === 'unavailable';
  const camOk = permStates.camera === 'granted' || permStates.camera === 'unavailable';
  const done = micOk && camOk;

  if (done) {
    grantBtn.classList.remove('btn-primary');
    grantBtn.classList.add('btn-success');
    grantBtn.textContent = 'All Set!';
    grantBtn.disabled = true;

    // Customize message based on what's available
    if (!hasCamera && !hasMicrophone) {
      allDone.textContent = 'No mic or camera detected. You can still record your screen. You can close this tab.';
    } else if (!hasCamera) {
      allDone.textContent = 'Microphone ready! No camera detected — webcam overlay will be disabled. You can close this tab.';
    } else {
      allDone.textContent = 'All permissions granted! You can close this tab and start recording.';
    }
    allDone.classList.add('visible');
    retryHint.classList.remove('visible');

    chrome.runtime.sendMessage({ type: 'PERMISSIONS_GRANTED' });
    setTimeout(() => window.close(), 3000);
  }

  return done;
}

// Request permissions
grantBtn.addEventListener('click', async () => {
  grantBtn.disabled = true;
  grantBtn.textContent = 'Requesting...';
  retryHint.classList.remove('visible');

  let anyDenied = false;

  // Request microphone (only if device exists)
  if (hasMicrophone && permStates.microphone !== 'granted') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop());
      permStates.microphone = 'granted';
      updatePermUI('microphone', 'granted');
    } catch (err) {
      permStates.microphone = 'denied';
      updatePermUI('microphone', 'denied');
      anyDenied = true;
    }
  }

  // Request camera (only if device exists)
  if (hasCamera && permStates.camera !== 'granted') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach(t => t.stop());
      permStates.camera = 'granted';
      updatePermUI('camera', 'granted');
    } catch (err) {
      permStates.camera = 'denied';
      updatePermUI('camera', 'denied');
      anyDenied = true;
    }
  }

  if (!checkAllDone()) {
    grantBtn.disabled = false;
    grantBtn.textContent = 'Retry Permissions';
    if (anyDenied) {
      retryHint.classList.add('visible');
    }
  }
});

// Init
checkPermissions();
