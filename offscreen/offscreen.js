// Lyve Recorder — Offscreen Document
// Handles saving recordings to user's chosen folder via File System Access API

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('LyveRecorderDB', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('handles'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadFolderHandle() {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction('handles', 'readonly');
      const req = tx.objectStore('handles').get('saveFolder');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (e) { return null; }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'SAVE_TO_FOLDER') {
    saveToFolder(message.blobData, message.mimeType, message.filename)
      .then(result => sendResponse(result))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }
  if (message.type === 'CHECK_FOLDER_AVAILABLE') {
    checkFolderAvailable()
      .then(result => sendResponse(result))
      .catch(() => sendResponse({ available: false }));
    return true;
  }
});

async function checkFolderAvailable() {
  const handle = await loadFolderHandle();
  if (!handle) return { available: false };
  const perm = await handle.queryPermission({ mode: 'readwrite' });
  return { available: perm === 'granted', folderName: handle.name };
}

async function saveToFolder(blobData, mimeType, filename) {
  const handle = await loadFolderHandle();
  if (!handle) return { success: false, usedFolder: false, error: 'No folder selected' };

  const perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted') return { success: false, usedFolder: false, error: 'Permission expired' };

  try {
    const fileHandle = await handle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    const blob = new Blob([blobData], { type: mimeType });
    await writable.write(blob);
    await writable.close();
    return { success: true, usedFolder: true, filename, folder: handle.name };
  } catch (err) {
    return { success: false, usedFolder: false, error: err.message };
  }
}
