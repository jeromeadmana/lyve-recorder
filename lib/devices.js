// Lyve Recorder — Device Detection Utility
// Detects available microphones and cameras

async function detectDevices() {
  const result = {
    hasMicrophone: false,
    hasCamera: false,
  };

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    result.hasMicrophone = devices.some(d => d.kind === 'audioinput');
    result.hasCamera = devices.some(d => d.kind === 'videoinput');
  } catch (e) {
    console.warn('Lyve: Could not enumerate devices', e);
  }

  return result;
}
