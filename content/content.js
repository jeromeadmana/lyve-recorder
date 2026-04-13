// Lyve Recorder — Content Script
// Handles: countdown, recording widget, webcam overlay, media capture

(() => {
  'use strict';

  // Guard against duplicate injection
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

  // DOM references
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
        // Show a click-to-start overlay — getDisplayMedia requires user gesture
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

  // ── Start Overlay (provides user gesture for getDisplayMedia) ──

  function showStartOverlay(settings, tabId) {
    // Remove any existing overlay
    removeStartOverlay();

    startOverlay = document.createElement('div');
    startOverlay.className = 'lyve-countdown-overlay';
    startOverlay.style.cursor = 'pointer';
    startOverlay.innerHTML = `
      <div style="text-align: center; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
        <div style="width: 80px; height: 80px; border-radius: 50%; background: linear-gradient(135deg, #FF4757, #FF3344); display: flex; align-items: center; justify-content: center; margin: 0 auto 20px; cursor: pointer; transition: transform 0.2s; box-shadow: 0 0 40px rgba(255, 71, 87, 0.4);">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="#fff">
            <circle cx="12" cy="12" r="8"/>
          </svg>
        </div>
        <div style="font-size: 20px; font-weight: 700; color: #fff; margin-bottom: 8px;">Click anywhere to start recording</div>
        <div style="font-size: 13px; color: #aaa;">Chrome requires a click to begin screen capture</div>
        <div style="margin-top: 16px;">
          <button class="lyve-cancel-btn" style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); color: #ccc; padding: 8px 20px; border-radius: 8px; font-size: 13px; cursor: pointer;">Cancel</button>
        </div>
      </div>
    `;

    document.body.appendChild(startOverlay);

    // Cancel button
    startOverlay.querySelector('.lyve-cancel-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      removeStartOverlay();
      chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    });

    // Click anywhere on overlay = user gesture → start capture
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
      // Build getDisplayMedia constraints
      const displayConstraints = {
        video: {
          displaySurface: settings.captureSource === 'tab' ? 'browser' :
                          settings.captureSource === 'window' ? 'window' : 'monitor',
        },
        audio: settings.tabAudio,
        // Include current tab in the picker and prefer it for "tab" mode
        selfBrowserSurface: 'include',
      };

      // For "Current Tab" mode, auto-select this tab without the picker
      if (settings.captureSource === 'tab') {
        displayConstraints.preferCurrentTab = true;
      }

      displayStream = await navigator.mediaDevices.getDisplayMedia(displayConstraints);

      // User cancelled the share dialog
      if (!displayStream) {
        cleanup();
        chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
        return;
      }

      // Handle user stopping share via browser UI
      displayStream.getVideoTracks()[0].addEventListener('ended', () => {
        stopRecording();
        chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
      });

      // Request microphone if enabled
      if (settings.microphone) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
          console.warn('Lyve: Microphone access denied, continuing without mic');
        }
      }

      // Request webcam if enabled
      if (settings.webcamOverlay) {
        try {
          webcamStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 320, height: 320, facingMode: 'user' },
          });
        } catch (err) {
          console.warn('Lyve: Camera access denied, continuing without webcam');
        }
      }

      // Show countdown
      const countdownSecs = settings.countdownSeconds || 3;
      if (countdownSecs > 0) {
        await showCountdown(countdownSecs);
      }

      // Play start beep
      playBeep();

      // Setup webcam overlay if available
      if (webcamStream && settings.webcamOverlay) {
        setupWebcamOverlay(settings);
      }

      // Combine streams and start recording
      startMediaRecording(settings);

      // Show recording widget
      showRecordingWidget();

    } catch (err) {
      console.error('Lyve: Recording failed to start', err);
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

      // Play tick for each countdown number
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
          numberEl.offsetHeight; // force reflow
          numberEl.style.animation = 'lyve-pulse 0.8s ease-in-out';
          playTick();
        }
      }, 1000);
    });
  }

  // ── Audio Feedback ──────────────────────────────────

  function playBeep() {
    try {
      const ctx = new AudioContext();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.frequency.value = 880;
      oscillator.type = 'sine';
      gain.gain.value = 0.3;
      oscillator.start();
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      oscillator.stop(ctx.currentTime + 0.3);
    } catch (e) {
      // Audio not available
    }
  }

  function playTick() {
    try {
      const ctx = new AudioContext();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.frequency.value = 600;
      oscillator.type = 'sine';
      gain.gain.value = 0.15;
      oscillator.start();
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      oscillator.stop(ctx.currentTime + 0.15);
    } catch (e) {
      // Audio not available
    }
  }

  // ── Media Recording ─────────────────────────────────

  function startMediaRecording(settings) {
    const tracks = [];

    // Video track from display
    const videoTrack = displayStream.getVideoTracks()[0];
    if (videoTrack) tracks.push(videoTrack);

    // Combine audio tracks if any audio source is available
    const audioTracks = [];

    if (settings.tabAudio && displayStream.getAudioTracks().length > 0) {
      audioTracks.push(displayStream.getAudioTracks()[0]);
    }

    if (micStream && micStream.getAudioTracks().length > 0) {
      audioTracks.push(micStream.getAudioTracks()[0]);
    }

    // If we have multiple audio tracks, mix them via AudioContext
    if (audioTracks.length > 1) {
      const audioCtx = new AudioContext();
      const destination = audioCtx.createMediaStreamDestination();
      audioTracks.forEach(track => {
        const source = audioCtx.createMediaStreamSource(new MediaStream([track]));
        source.connect(destination);
      });
      tracks.push(destination.stream.getAudioTracks()[0]);
    } else if (audioTracks.length === 1) {
      // Single audio track — use directly, no mixing needed
      tracks.push(audioTracks[0]);
    }

    combinedStream = new MediaStream(tracks);
    recordedChunks = [];

    // Pick a supported mimeType — VP8 is most compatible
    const hasAudio = tracks.some(t => t.kind === 'audio');
    let mimeType = '';
    const candidates = hasAudio
      ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
      : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];

    for (const candidate of candidates) {
      if (MediaRecorder.isTypeSupported(candidate)) {
        mimeType = candidate;
        break;
      }
    }

    console.log('Lyve: Using mimeType:', mimeType, '| Tracks:', tracks.map(t => t.kind));

    mediaRecorder = new MediaRecorder(combinedStream, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: 5000000,
    });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        recordedChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = () => {
      saveRecording(mimeType || 'video/webm');
    };

    // Don't use timeslice — it can produce corrupt WebM headers
    mediaRecorder.start();
    recordingStartTime = Date.now();
  }

  // ── Save Recording ──────────────────────────────────

  function saveRecording(mimeType) {
    if (recordedChunks.length === 0) {
      console.warn('Lyve: No recorded data to save');
      return;
    }

    const blob = new Blob(recordedChunks, { type: mimeType || 'video/webm' });
    console.log('Lyve: Saving recording, size:', (blob.size / 1024 / 1024).toFixed(2), 'MB');

    const url = URL.createObjectURL(blob);
    const filename = `lyve-recording-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;

    // Download via anchor tag (blob URLs only work in the same context)
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();

    // Cleanup
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 5000);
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

    // Timer
    timerInterval = setInterval(updateTimer, 1000);

    // Button handlers
    recordingWidget.querySelector('.lyve-btn-pause').addEventListener('click', (e) => {
      e.stopPropagation();
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        if (isPaused) {
          mediaRecorder.resume();
          isPaused = false;
        } else {
          mediaRecorder.pause();
          isPaused = true;
        }
        updatePauseUI();
        chrome.runtime.sendMessage({ type: 'PAUSE_RECORDING' });
      }
    });

    recordingWidget.querySelector('.lyve-btn-stop').addEventListener('click', (e) => {
      e.stopPropagation();
      stopRecording();
      chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    });

    // Make widget draggable
    makeDraggable(recordingWidget);
  }

  function updateTimer() {
    if (!recordingWidget || !recordingStartTime) return;
    const timerEl = recordingWidget.querySelector('.lyve-recording-timer');
    if (!timerEl) return;

    const elapsed = Date.now() - recordingStartTime;
    const mins = Math.floor(elapsed / 60000).toString().padStart(2, '0');
    const secs = Math.floor((elapsed % 60000) / 1000).toString().padStart(2, '0');
    timerEl.textContent = `${mins}:${secs}`;
  }

  function updatePauseUI() {
    if (!recordingWidget) return;
    const dot = recordingWidget.querySelector('.lyve-recording-dot');
    const pauseBtn = recordingWidget.querySelector('.lyve-btn-pause');

    if (isPaused) {
      dot.classList.add('paused');
      pauseBtn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="#4CAF50">
          <polygon points="5 3 19 12 5 21 5 3"/>
        </svg>
      `;
      pauseBtn.title = 'Resume';
    } else {
      dot.classList.remove('paused');
      pauseBtn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="#FFA500">
          <rect x="6" y="4" width="4" height="16" rx="1"/>
          <rect x="14" y="4" width="4" height="16" rx="1"/>
        </svg>
      `;
      pauseBtn.title = 'Pause';
    }
  }

  function togglePause(paused) {
    isPaused = paused;
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      if (isPaused) {
        mediaRecorder.pause();
      } else {
        mediaRecorder.resume();
      }
    }
    updatePauseUI();
  }

  // ── Webcam Overlay ──────────────────────────────────

  function setupWebcamOverlay(settings) {
    webcamContainer = document.createElement('div');
    webcamContainer.className = `lyve-webcam-container ${settings.webcamPosition || 'bottom-right'}`;

    if (settings.webcamBackground === 'blur' || settings.webcamBackground === 'image') {
      // Use canvas for background effects
      webcamCanvas = document.createElement('canvas');
      webcamCanvas.width = 320;
      webcamCanvas.height = 320;
      webcamCtx = webcamCanvas.getContext('2d');
      webcamContainer.appendChild(webcamCanvas);

      const video = document.createElement('video');
      video.srcObject = webcamStream;
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      video.style.display = 'none';
      webcamContainer.appendChild(video);

      // Start background effect rendering
      startBackgroundEffect(video, settings);
    } else {
      // Direct video — no effects
      const video = document.createElement('video');
      video.srcObject = webcamStream;
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      webcamContainer.appendChild(video);
    }

    document.body.appendChild(webcamContainer);
    makeDraggable(webcamContainer);
  }

  function startBackgroundEffect(video, settings) {
    let bgImage = null;

    if (settings.webcamBackground === 'image' && settings.webcamBgImage) {
      bgImage = new Image();
      bgImage.src = settings.webcamBgImage;
    }

    bgEffectInterval = setInterval(() => {
      if (!webcamCtx || !video.videoWidth) return;

      const w = webcamCanvas.width;
      const h = webcamCanvas.height;

      if (settings.webcamBackground === 'blur') {
        webcamCtx.filter = 'blur(12px)';
        webcamCtx.drawImage(video, 0, 0, w, h);
        webcamCtx.filter = 'none';
        const centerSize = w * 0.65;
        const cx = w / 2;
        const cy = h / 2;
        webcamCtx.save();
        webcamCtx.beginPath();
        webcamCtx.ellipse(cx, cy, centerSize / 2, centerSize / 1.6, 0, 0, Math.PI * 2);
        webcamCtx.clip();
        webcamCtx.drawImage(video, 0, 0, w, h);
        webcamCtx.restore();
      } else if (settings.webcamBackground === 'image' && bgImage && bgImage.complete) {
        webcamCtx.drawImage(bgImage, 0, 0, w, h);
        const centerSize = w * 0.65;
        const cx = w / 2;
        const cy = h / 2;
        webcamCtx.save();
        webcamCtx.beginPath();
        webcamCtx.ellipse(cx, cy, centerSize / 2, centerSize / 1.6, 0, 0, Math.PI * 2);
        webcamCtx.clip();
        webcamCtx.drawImage(video, 0, 0, w, h);
        webcamCtx.restore();
      }
    }, 1000 / 30);
  }

  // ── Draggable ───────────────────────────────────────

  function makeDraggable(element) {
    let isDragging = false;
    let startX, startY, startLeft, startTop;

    element.addEventListener('mousedown', (e) => {
      if (e.target.closest('.lyve-widget-btn')) return;
      isDragging = true;
      element.classList.add('dragging');

      const rect = element.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;

      element.style.position = 'fixed';
      element.style.left = startLeft + 'px';
      element.style.top = startTop + 'px';
      element.style.right = 'auto';
      element.style.bottom = 'auto';
      element.style.transform = 'none';

      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      element.style.left = (startLeft + dx) + 'px';
      element.style.top = (startTop + dy) + 'px';
    });

    document.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        element.classList.remove('dragging');
      }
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
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }

    if (bgEffectInterval) {
      clearInterval(bgEffectInterval);
      bgEffectInterval = null;
    }

    if (displayStream) {
      displayStream.getTracks().forEach(t => t.stop());
      displayStream = null;
    }
    if (micStream) {
      micStream.getTracks().forEach(t => t.stop());
      micStream = null;
    }
    if (webcamStream) {
      webcamStream.getTracks().forEach(t => t.stop());
      webcamStream = null;
    }
    if (combinedStream) {
      combinedStream.getTracks().forEach(t => t.stop());
      combinedStream = null;
    }

    removeStartOverlay();

    if (countdownOverlay && countdownOverlay.parentNode) {
      countdownOverlay.parentNode.removeChild(countdownOverlay);
      countdownOverlay = null;
    }
    if (recordingWidget && recordingWidget.parentNode) {
      recordingWidget.parentNode.removeChild(recordingWidget);
      recordingWidget = null;
    }
    if (webcamContainer && webcamContainer.parentNode) {
      webcamContainer.parentNode.removeChild(webcamContainer);
      webcamContainer = null;
    }

    mediaRecorder = null;
    recordedChunks = [];
    isPaused = false;
    recordingStartTime = null;
    webcamCanvas = null;
    webcamCtx = null;
  }

})();
