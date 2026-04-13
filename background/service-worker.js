// Lyve Recorder — Service Worker (Background)
// Coordinates recording state, messaging between popup/content/options

const DEFAULT_SETTINGS = {
  captureSource: 'tab',
  webcamOverlay: false,
  webcamBackground: 'none',
  webcamBgImage: '',
  tabAudio: true,
  microphone: true,
  countdownSeconds: 3,
  webcamPosition: 'bottom-right',
};

let recordingState = {
  isRecording: false,
  isPaused: false,
  tabId: null,
  startTime: null,
  controlsWindowId: null,
};

// Initialize default settings on install
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get('settings');
  if (!existing.settings) {
    await chrome.storage.sync.set({ settings: DEFAULT_SETTINGS });
  }
});

// ── Offscreen Document Management ─────────────────────

async function ensureOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  if (existingContexts.length > 0) return;

  await chrome.offscreen.createDocument({
    url: 'offscreen/offscreen.html',
    reasons: ['BLOBS'],
    justification: 'Save recordings to user-selected folder via File System Access API',
  });
}

// ── Message router ────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'GET_SETTINGS':
      chrome.storage.sync.get('settings').then(({ settings }) => {
        sendResponse(settings || DEFAULT_SETTINGS);
      });
      return true;

    case 'SAVE_SETTINGS':
      chrome.storage.sync.set({ settings: message.settings }).then(() => {
        sendResponse({ success: true });
      });
      return true;

    case 'GET_STATE':
      sendResponse(recordingState);
      return false;

    case 'START_RECORDING':
      recordingState = {
        isRecording: true,
        isPaused: false,
        tabId: message.tabId,
        startTime: Date.now(),
        controlsWindowId: null,
      };
      // Open floating controls window for screen/window capture
      if (message.settings && message.settings.captureSource !== 'tab') {
        openControlsWindow(recordingState.startTime);
      }
      sendResponse({ success: true });
      return false;

    case 'PAUSE_RECORDING':
      recordingState.isPaused = !recordingState.isPaused;
      if (recordingState.tabId) {
        chrome.tabs.sendMessage(recordingState.tabId, {
          type: 'RECORDING_PAUSED',
          isPaused: recordingState.isPaused,
        }).catch(() => {});
      }
      sendResponse({ isPaused: recordingState.isPaused });
      return false;

    case 'STOP_RECORDING':
      if (recordingState.tabId) {
        chrome.tabs.sendMessage(recordingState.tabId, {
          type: 'RECORDING_STOPPED',
        }).catch(() => {});
      }
      closeControlsWindow();
      recordingState = { isRecording: false, isPaused: false, tabId: null, startTime: null, controlsWindowId: null };
      sendResponse({ success: true });
      return false;

    case 'SAVE_RECORDING_TO_FOLDER':
      handleSaveToFolder(message).then(result => sendResponse(result));
      return true;

    case 'CHECK_FOLDER_AVAILABLE':
      handleCheckFolder().then(result => sendResponse(result));
      return true;

    case 'PERMISSIONS_GRANTED':
      sendResponse({ success: true });
      return false;

    default:
      return false;
  }
});

// ── Floating Controls Window ──────────────────────────

async function openControlsWindow(startTime) {
  try {
    const win = await chrome.windows.create({
      url: `controls/controls.html?startTime=${startTime}`,
      type: 'popup',
      width: 300,
      height: 80,
      top: 20,
      left: Math.round(screen.availWidth / 2 - 150),
      focused: false,
    });
    recordingState.controlsWindowId = win.id;

    // Keep it on top by refocusing if it loses focus
    // (Chrome doesn't have true always-on-top, but this helps)
  } catch (err) {
    console.warn('Lyve SW: Failed to open controls window', err);
  }
}

function closeControlsWindow() {
  if (recordingState.controlsWindowId) {
    chrome.windows.remove(recordingState.controlsWindowId).catch(() => {});
    recordingState.controlsWindowId = null;
  }
}

// ── Folder Handlers ───────────────────────────────────

async function handleSaveToFolder(message) {
  try {
    await ensureOffscreenDocument();
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({
        type: 'SAVE_TO_FOLDER',
        blobData: message.blobData,
        mimeType: message.mimeType,
        filename: message.filename,
      }, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ success: false, usedFolder: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(response || { success: false, usedFolder: false });
        }
      });
    });
  } catch (err) {
    return { success: false, usedFolder: false, error: err.message };
  }
}

async function handleCheckFolder() {
  try {
    await ensureOffscreenDocument();
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'CHECK_FOLDER_AVAILABLE' }, (response) => {
        if (chrome.runtime.lastError) resolve({ available: false });
        else resolve(response || { available: false });
      });
    });
  } catch (err) {
    return { available: false };
  }
}
