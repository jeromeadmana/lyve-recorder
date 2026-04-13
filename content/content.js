// Lyve Recorder — Content Script
// Handles: click overlay, countdown, recording, widget, webcam overlay

(() => {
  'use strict';

  if (window.__lyveRecorderLoaded) return;
  window.__lyveRecorderLoaded = true;

  let mediaRecorder = null;
  let recordedChunks = [];
  let displayStream = null;
  let micStream = null;
  let webcamStream = null;
  let combinedStream = null;
  let timerInterval = null;
  let recordingStartTime = null;
  let isPaused = false;

  let startOverlay = null;
  let countdownOverlay = null;
  let recordingWidget = null;
  let webcamContainer = null;
  let webcamCanvas = null;
  let webcamCtx = null;
  let bgEffectInterval = null;

  // ── Message Listener ────────────────────────────────

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'INIT_RECORDING':
        showStartOverlay(message.settings, message.tabId);
        sendResponse({ success: true });
        break;
      case 'STOP_RECORDING':
      case 'RECORDING_STOPPED':
        stopRecording();
        sendResponse({ success: true });
        break;
      case 'RECORDING_PAUSED':
        togglePause(message.isPaused);
        sendResponse({ success: true });
        break;
      default:
        break;
    }
    return false;
  });

  // ── Click Overlay ───────────────────────────────────

  function showStartOverlay(settings, tabId) {
    removeStartOverlay();

    startOverlay = document.createElement('div');
    startOverlay.className = 'lyve-countdown-overlay';
    startOverlay.style.cursor = 'pointer';
    startOverlay.innerHTML = `
      <div style="text-align: center; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
        <div style="width: 80px; height: 80px; border-radius: 50%; background: linear-gradient(135deg, #FF4757, #FF3344); display: flex; align-items: center; justify-content: center; margin: 0 auto 20px; cursor: pointer; box-shadow: 0 0 40px rgba(255, 71, 87, 0.4);">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2">
            <rect x="2" y="3" width="20" height="14" rx="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
        </div>
        <div style="font-size: 20px; font-weight: 700; color: #fff; margin-bottom: 8px;">Click to choose what to share</div>
        <div style="font-size: 13px; color: #aaa; line-height: 1.6;">Select a tab, window, or screen to record</div>
        <div style="margin-top: 16px;">
          <button class="lyve-cancel-btn" style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); color: #ccc; padding: 8px 20px; border-radius: 8px; font-size: 13px; cursor: pointer;">Cancel</button>
        </div>
      </div>
    `;

    document.body.appendChild(startOverlay);

    startOverlay.querySelector('.lyve-cancel-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      removeStartOverlay();
      chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    });

    startOverlay.addEventListener('click', async (e) => {
      if (e.target.closest('.lyve-cancel-btn')) return;
      removeStartOverlay();
      await initRecording(settings, tabId);
    });
  }

  function removeStartOverlay() {
    if (startOverlay && startOverlay.parentNode) {
      startOverlay.parentNode.removeChild(startOverlay);
    }
    startOverlay = null;
  }

  // ── Init Recording ──────────────────────────────────

  async function initRecording(settings, tabId) {
    try {
      // 1. Screen picker (getDisplayMedia) — user gesture from overlay click
      const displayConstraints = {
        video: {
          displaySurface: settings.captureSource === 'tab' ? 'browser' :
                          settings.captureSource === 'window' ? 'window' : 'monitor',
        },
        audio: settings.tabAudio,
        selfBrowserSurface: 'include',
      };
      if (settings.captureSource === 'tab') {
        displayConstraints.preferCurrentTab = true;
      }

      displayStream = await navigator.mediaDevices.getDisplayMedia(displayConstraints);

      if (!displayStream) {
        cleanup();
        chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
        return;
      }

      displayStream.getVideoTracks()[0].addEventListener('ended', () => {
        stopRecording();
        chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
      });

      // 2. Get mic
      if (settings.microphone) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
          console.warn('Lyve: Mic denied, continuing without');
        }
      }

      // 3. Get webcam
      if (settings.webcamOverlay) {
        try {
          webcamStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 320, height: 320, facingMode: 'user' },
          });
        } catch (err) {
          console.warn('Lyve: Camera denied, continuing without');
        }
      }

      // 4. Countdown (MediaRecorder not started yet — won't be in recording)
      const countdownSecs = settings.countdownSeconds || 3;
      if (countdownSecs > 0) {
        await showCountdown(countdownSecs);
        await new Promise(r => setTimeout(r, 200));
      }

      // 5. Beep
      playBeep();

      // 6. Webcam overlay
      if (webcamStream && settings.webcamOverlay) {
        setupWebcamOverlay(settings);
      }

      // 7. Start MediaRecorder — clean, after countdown
      startMediaRecording(settings);

      // 8. Show widget
      showRecordingWidget();

    } catch (err) {
      console.error('Lyve: Recording failed', err);
      cleanup();
      chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    }
  }

  // ── Countdown ───────────────────────────────────────

  function showCountdown(seconds) {
    return new Promise((resolve) => {
      countdownOverlay = document.createElement('div');
      countdownOverlay.className = 'lyve-countdown-overlay';
      document.body.appendChild(countdownOverlay);

      let count = seconds;
      const numberEl = document.createElement('div');
      numberEl.className = 'lyve-countdown-number';
      numberEl.textContent = count;
      countdownOverlay.appendChild(numberEl);
      playTick();

      const interval = setInterval(() => {
        count--;
        if (count <= 0) {
          clearInterval(interval);
          if (countdownOverlay && countdownOverlay.parentNode) {
            countdownOverlay.parentNode.removeChild(countdownOverlay);
          }
          countdownOverlay = null;
          resolve();
        } else {
          numberEl.textContent = count;
          numberEl.style.animation = 'none';
          numberEl.offsetHeight;
          numberEl.style.animation = 'lyve-pulse 0.8s ease-in-out';
          playTick();
        }
      }, 1000);
    });
  }

  // ── Audio ───────────────────────────────────────────

  function playBeep() {
    try {
      const ctx = new AudioContext();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = 880; o.type = 'sine'; g.gain.value = 0.3;
      o.start();
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      o.stop(ctx.currentTime + 0.3);
    } catch (e) {}
  }

  function playTick() {
    try {
      const ctx = new AudioContext();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = 600; o.type = 'sine'; g.gain.value = 0.15;
      o.start();
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      o.stop(ctx.currentTime + 0.15);
    } catch (e) {}
  }

  // ── Media Recording ─────────────────────────────────

  function startMediaRecording(settings) {
    const tracks = [];
    const videoTrack = displayStream.getVideoTracks()[0];
    if (videoTrack) tracks.push(videoTrack);

    const audioTracks = [];
    if (settings.tabAudio && displayStream.getAudioTracks().length > 0) {
      audioTracks.push(displayStream.getAudioTracks()[0]);
    }
    if (micStream && micStream.getAudioTracks().length > 0) {
      audioTracks.push(micStream.getAudioTracks()[0]);
    }

    if (audioTracks.length > 1) {
      const audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();
      audioTracks.forEach(t => {
        audioCtx.createMediaStreamSource(new MediaStream([t])).connect(dest);
      });
      tracks.push(dest.stream.getAudioTracks()[0]);
    } else if (audioTracks.length === 1) {
      tracks.push(audioTracks[0]);
    }

    combinedStream = new MediaStream(tracks);
    recordedChunks = [];

    const hasAudio = tracks.some(t => t.kind === 'audio');
    const candidates = hasAudio
      ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
      : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];

    let mimeType = '';
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c)) { mimeType = c; break; }
    }

    mediaRecorder = new MediaRecorder(combinedStream, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: 5000000,
    });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => saveRecording(mimeType || 'video/webm');

    mediaRecorder.start();
    recordingStartTime = Date.now();
  }

  // ── Save ────────────────────────────────────────────

  async function saveRecording(mimeType) {
    if (recordedChunks.length === 0) return;

    const blob = new Blob(recordedChunks, { type: mimeType });
    const filename = `lyve-recording-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;

    // Try folder save via offscreen
    let savedToFolder = false;
    try {
      const arrayBuffer = await blob.arrayBuffer();
      const result = await new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: 'SAVE_RECORDING_TO_FOLDER',
          blobData: arrayBuffer,
          mimeType: mimeType,
          filename: filename,
        }, (response) => {
          if (chrome.runtime.lastError) resolve({ success: false });
          else resolve(response || { success: false });
        });
      });

      if (result && result.success && result.usedFolder) {
        savedToFolder = true;
        showSaveNotification(`Saved to ${result.folder}/${filename}`);
      }
    } catch (err) {
      console.warn('Lyve: Folder save failed', err);
    }

    // Fallback: anchor download
    if (!savedToFolder) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename; a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 5000);
      showSaveNotification(`Downloaded: ${filename}`);
    }
  }

  function showSaveNotification(text) {
    const notif = document.createElement('div');
    notif.style.cssText = `
      position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
      background: rgba(20, 20, 35, 0.95); border: 1px solid rgba(76, 175, 80, 0.4);
      color: #4CAF50; padding: 12px 24px; border-radius: 10px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 13px; font-weight: 500; z-index: 2147483647;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4); transition: opacity 0.3s, transform 0.3s;
    `;
    notif.textContent = text;
    document.body.appendChild(notif);
    setTimeout(() => {
      notif.style.opacity = '0';
      notif.style.transform = 'translateX(-50%) translateY(10px)';
      setTimeout(() => { if (notif.parentNode) notif.parentNode.removeChild(notif); }, 300);
    }, 4000);
  }

  // ── Recording Widget ────────────────────────────────

  function showRecordingWidget() {
    recordingWidget = document.createElement('div');
    recordingWidget.className = 'lyve-recording-widget';
    recordingWidget.innerHTML = `
      <div class="lyve-recording-dot"></div>
      <div class="lyve-recording-timer">00:00</div>
      <button class="lyve-widget-btn lyve-btn-pause" title="Pause">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="#FFA500">
          <rect x="6" y="4" width="4" height="16" rx="1"/>
          <rect x="14" y="4" width="4" height="16" rx="1"/>
        </svg>
      </button>
      <button class="lyve-widget-btn lyve-btn-stop" title="Stop">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="#FF4757">
          <rect x="6" y="6" width="12" height="12" rx="2"/>
        </svg>
      </button>
    `;
    document.body.appendChild(recordingWidget);
    timerInterval = setInterval(updateTimer, 1000);

    recordingWidget.querySelector('.lyve-btn-pause').addEventListener('click', (e) => {
      e.stopPropagation();
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        isPaused = !isPaused;
        if (isPaused) mediaRecorder.pause(); else mediaRecorder.resume();
        updatePauseUI();
        chrome.runtime.sendMessage({ type: 'PAUSE_RECORDING' });
      }
    });

    recordingWidget.querySelector('.lyve-btn-stop').addEventListener('click', (e) => {
      e.stopPropagation();
      stopRecording();
      chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    });

    makeDraggable(recordingWidget);
  }

  function updateTimer() {
    if (!recordingWidget || !recordingStartTime) return;
    const el = recordingWidget.querySelector('.lyve-recording-timer');
    if (!el) return;
    const elapsed = Date.now() - recordingStartTime;
    el.textContent =
      Math.floor(elapsed / 60000).toString().padStart(2, '0') + ':' +
      Math.floor((elapsed % 60000) / 1000).toString().padStart(2, '0');
  }

  function updatePauseUI() {
    if (!recordingWidget) return;
    const dot = recordingWidget.querySelector('.lyve-recording-dot');
    const btn = recordingWidget.querySelector('.lyve-btn-pause');
    if (isPaused) {
      dot.classList.add('paused');
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="#4CAF50"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
      btn.title = 'Resume';
    } else {
      dot.classList.remove('paused');
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="#FFA500"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
      btn.title = 'Pause';
    }
  }

  function togglePause(paused) {
    isPaused = paused;
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      if (isPaused) mediaRecorder.pause(); else mediaRecorder.resume();
    }
    updatePauseUI();
  }

  // ── Webcam Overlay ──────────────────────────────────

  function setupWebcamOverlay(settings) {
    webcamContainer = document.createElement('div');
    webcamContainer.className = `lyve-webcam-container ${settings.webcamPosition || 'bottom-right'}`;

    if (settings.webcamBackground === 'blur' || settings.webcamBackground === 'image') {
      webcamCanvas = document.createElement('canvas');
      webcamCanvas.width = 320; webcamCanvas.height = 320;
      webcamCtx = webcamCanvas.getContext('2d');
      webcamContainer.appendChild(webcamCanvas);

      const video = document.createElement('video');
      video.srcObject = webcamStream; video.autoplay = true; video.muted = true;
      video.playsInline = true; video.style.display = 'none';
      webcamContainer.appendChild(video);
      startBackgroundEffect(video, settings);
    } else {
      const video = document.createElement('video');
      video.srcObject = webcamStream; video.autoplay = true; video.muted = true;
      video.playsInline = true;
      webcamContainer.appendChild(video);
    }

    document.body.appendChild(webcamContainer);
    makeDraggable(webcamContainer);
  }

  function startBackgroundEffect(video, settings) {
    let bgImage = null;
    if (settings.webcamBackground === 'image' && settings.webcamBgImage) {
      bgImage = new Image(); bgImage.src = settings.webcamBgImage;
    }
    bgEffectInterval = setInterval(() => {
      if (!webcamCtx || !video.videoWidth) return;
      const w = webcamCanvas.width, h = webcamCanvas.height;
      const cx = w / 2, cy = h / 2, cs = w * 0.65;
      if (settings.webcamBackground === 'blur') {
        webcamCtx.filter = 'blur(12px)';
        webcamCtx.drawImage(video, 0, 0, w, h);
        webcamCtx.filter = 'none';
        webcamCtx.save(); webcamCtx.beginPath();
        webcamCtx.ellipse(cx, cy, cs / 2, cs / 1.6, 0, 0, Math.PI * 2);
        webcamCtx.clip(); webcamCtx.drawImage(video, 0, 0, w, h); webcamCtx.restore();
      } else if (settings.webcamBackground === 'image' && bgImage && bgImage.complete) {
        webcamCtx.drawImage(bgImage, 0, 0, w, h);
        webcamCtx.save(); webcamCtx.beginPath();
        webcamCtx.ellipse(cx, cy, cs / 2, cs / 1.6, 0, 0, Math.PI * 2);
        webcamCtx.clip(); webcamCtx.drawImage(video, 0, 0, w, h); webcamCtx.restore();
      }
    }, 1000 / 30);
  }

  // ── Draggable ───────────────────────────────────────

  function makeDraggable(element) {
    let isDragging = false, startX, startY, startLeft, startTop;
    element.addEventListener('mousedown', (e) => {
      if (e.target.closest('.lyve-widget-btn')) return;
      isDragging = true; element.classList.add('dragging');
      const rect = element.getBoundingClientRect();
      startX = e.clientX; startY = e.clientY;
      startLeft = rect.left; startTop = rect.top;
      element.style.position = 'fixed';
      element.style.left = startLeft + 'px'; element.style.top = startTop + 'px';
      element.style.right = 'auto'; element.style.bottom = 'auto';
      element.style.transform = 'none';
      e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      element.style.left = (startLeft + e.clientX - startX) + 'px';
      element.style.top = (startTop + e.clientY - startY) + 'px';
    });
    document.addEventListener('mouseup', () => {
      if (isDragging) { isDragging = false; element.classList.remove('dragging'); }
    });
  }

  // ── Stop & Cleanup ──────────────────────────────────

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }
    cleanup();
  }

  function cleanup() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (bgEffectInterval) { clearInterval(bgEffectInterval); bgEffectInterval = null; }
    if (displayStream) { displayStream.getTracks().forEach(t => t.stop()); displayStream = null; }
    if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
    if (webcamStream) { webcamStream.getTracks().forEach(t => t.stop()); webcamStream = null; }
    if (combinedStream) { combinedStream.getTracks().forEach(t => t.stop()); combinedStream = null; }

    removeStartOverlay();
    if (countdownOverlay && countdownOverlay.parentNode) {
      countdownOverlay.parentNode.removeChild(countdownOverlay); countdownOverlay = null;
    }
    if (recordingWidget && recordingWidget.parentNode) {
      recordingWidget.parentNode.removeChild(recordingWidget); recordingWidget = null;
    }
    if (webcamContainer && webcamContainer.parentNode) {
      webcamContainer.parentNode.removeChild(webcamContainer); webcamContainer = null;
    }

    mediaRecorder = null; recordedChunks = [];
    isPaused = false; recordingStartTime = null;
    webcamCanvas = null; webcamCtx = null;
  }

})();
