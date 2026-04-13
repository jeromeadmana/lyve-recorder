// Lyve Recorder — Floating Controls Window
// Shows timer, pause, stop for non-tab recordings (screen/window)

let isPaused = false;
let startTime = Date.now();
let timerInterval = null;

const timerEl = document.getElementById('timer');
const recDot = document.getElementById('rec-dot');
const pauseBtn = document.getElementById('pause-btn');
const stopBtn = document.getElementById('stop-btn');

// Get start time from URL params
const params = new URLSearchParams(window.location.search);
if (params.get('startTime')) {
  startTime = parseInt(params.get('startTime'));
}

// Timer
timerInterval = setInterval(() => {
  if (isPaused) return;
  const elapsed = Date.now() - startTime;
  const mins = Math.floor(elapsed / 60000).toString().padStart(2, '0');
  const secs = Math.floor((elapsed % 60000) / 1000).toString().padStart(2, '0');
  timerEl.textContent = `${mins}:${secs}`;
}, 1000);

// Pause
pauseBtn.addEventListener('click', () => {
  isPaused = !isPaused;
  recDot.classList.toggle('paused', isPaused);

  if (isPaused) {
    pauseBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="#4CAF50"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
    pauseBtn.title = 'Resume';
  } else {
    pauseBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="#FFA500"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
    pauseBtn.title = 'Pause';
  }

  chrome.runtime.sendMessage({ type: 'PAUSE_RECORDING' });
});

// Stop
stopBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
  clearInterval(timerInterval);
  window.close();
});

// Listen for external stop (e.g., user stops sharing from browser)
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'RECORDING_STOPPED') {
    clearInterval(timerInterval);
    window.close();
  }
});
