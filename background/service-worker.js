// Lyve Recorder — Service Worker (Background)
// Coordinates recording state, messaging between popup/content/options

const DEFAULT_SETTINGS = {
  captureSource: 'tab',       // 'tab' | 'screen' | 'window'
  webcamOverlay: false,
  webcamBackground: 'none',   // 'none' | 'blur' | 'image'
  webcamBgImage: '',           // data URL for custom image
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
};

// Initialize default settings on install
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get('settings');
  if (!existing.settings) {
    await chrome.storage.sync.set({ settings: DEFAULT_SETTINGS });
  }
});

// Message router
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
      };
      // Notify content script to show widget
      if (message.tabId) {
        chrome.tabs.sendMessage(message.tabId, {
          type: 'RECORDING_STARTED',
          settings: message.settings,
        });
      }
      sendResponse({ success: true });
      return false;

    case 'PAUSE_RECORDING':
      recordingState.isPaused = !recordingState.isPaused;
      if (recordingState.tabId) {
        chrome.tabs.sendMessage(recordingState.tabId, {
          type: 'RECORDING_PAUSED',
          isPaused: recordingState.isPaused,
        });
      }
      sendResponse({ isPaused: recordingState.isPaused });
      return false;

    case 'STOP_RECORDING':
      if (recordingState.tabId) {
        chrome.tabs.sendMessage(recordingState.tabId, {
          type: 'RECORDING_STOPPED',
        });
      }
      recordingState = {
        isRecording: false,
        isPaused: false,
        tabId: null,
        startTime: null,
      };
      sendResponse({ success: true });
      return false;

    case 'DOWNLOAD_RECORDING':
      const filename = `lyve-recording-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
      chrome.downloads.download({
        url: message.url,
        filename: filename,
        saveAs: false,
      }).then((downloadId) => {
        sendResponse({ success: true, downloadId });
      });
      return true;

    case 'UPDATE_WEBCAM_POSITION':
      if (recordingState.tabId) {
        chrome.tabs.sendMessage(recordingState.tabId, {
          type: 'UPDATE_WEBCAM_POSITION',
          position: message.position,
        });
      }
      sendResponse({ success: true });
      return false;

    default:
      return false;
  }
});

// Badge updates
function updateBadge(isRecording, isPaused) {
  if (isRecording) {
    chrome.action.setBadgeText({ text: isPaused ? '⏸' : 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: isPaused ? '#FFA500' : '#FF0000' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}
