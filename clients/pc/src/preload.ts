// =====================================================
// PRELOAD SCRIPT
// =====================================================

const fs = require('fs');
const path = require('path');
const os = require('os');

const logFile = path.join(os.homedir(), 'reelview-preload.log');

function log(msg: string) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try { fs.appendFileSync(logFile, line); } catch (e) {}
}

try {
  fs.writeFileSync(logFile, `=== PRELOAD ${new Date().toISOString()} ===\n`);
  log('Preload loaded');
} catch (e: any) {}

let ipcRenderer: any;
try {
  const electron = require('electron');
  ipcRenderer = electron.ipcRenderer;
  log('ipcRenderer loaded');

  // === REELVIEW_SETTINGS_HYDRATION ===
  try {
    const parseObj = (s: any): Record<string, any> => {
      try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
    };
    const mergeItem = (a: any, b: any) => {
      const aTs = Number(a?.last_updated || 0), bTs = Number(b?.last_updated || 0);
      const newer = aTs >= bTs ? a : b, older = newer === a ? b : a;
      const aS = Number(a?.last_season_watched || 0), aE = Number(a?.last_episode_watched || 0);
      const bS = Number(b?.last_season_watched || 0), bE = Number(b?.last_episode_watched || 0);
      const useB = bS > aS || (bS === aS && bE > aE);
      const bestS = useB ? bS : aS, bestE = useB ? bE : aE;
      return {
        ...older, ...newer,
        last_season_watched: bestS > 0 ? String(bestS) : (newer?.last_season_watched || older?.last_season_watched),
        last_episode_watched: bestE > 0 ? String(bestE) : (newer?.last_episode_watched || older?.last_episode_watched),
        last_updated: Math.max(aTs, bTs),
        show_progress: { ...(older?.show_progress || {}), ...(newer?.show_progress || {}) },
      };
    };

    const backup = ipcRenderer.sendSync('get-settings-backup') || {};
    let restored = 0;
    for (const [k, v] of Object.entries(backup)) {
      if (typeof v !== 'string') continue;
      const cur = window.localStorage.getItem(k);
      if (k === 'vidLinkProgress') {
        const a = parseObj(cur), b = parseObj(v), m: Record<string, any> = { ...a };
        for (const [id, item] of Object.entries(b)) {
          m[id] = m[id] ? mergeItem(m[id], item) : item;
        }
        window.localStorage.setItem(k, JSON.stringify(m));
        restored++;
      } else if (k === 'vidLinkWatchlist' || k === 'vidLinkDismissed' || k === 'vidLinkCustomData') {
        window.localStorage.setItem(k, JSON.stringify({ ...parseObj(cur), ...parseObj(v) }));
        restored++;
      } else if (cur === null) {
        window.localStorage.setItem(k, v);
        restored++;
      }
    }
    if (restored > 0) {
      log(`Merged/restored ${restored} setting(s) from persistent backup into ${window.location.origin}`);
    }

    // Keep persistent backup synced whenever localStorage changes
    const syncBackup = () => {
      try {
        const snapshot: Record<string, string> = {};
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (key && key !== 'REELVIEW_OVERLAY_LOGS') {
            const val = window.localStorage.getItem(key);
            if (val !== null) snapshot[key] = val;
          }
        }
        ipcRenderer.send('save-settings-backup', snapshot);
      } catch (err: any) {
        log(`Settings backup sync error: ${err?.message || err}`);
      }
    };

    const origSetItem = Storage.prototype.setItem;
    const origRemoveItem = Storage.prototype.removeItem;
    let syncTimer: any = null;
    const scheduleSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(syncBackup, 300);
    };

    Storage.prototype.setItem = function (key: string, value: string) {
      origSetItem.call(this, key, value);
      if (this === window.localStorage) scheduleSync();
    };
    Storage.prototype.removeItem = function (key: string) {
      origRemoveItem.call(this, key);
      if (this === window.localStorage) scheduleSync();
    };
  } catch (hydrateErr: any) {
    log(`Settings hydration error: ${hydrateErr?.message || hydrateErr}`);
  }
} catch (e: any) {
  log(`ERROR: ${e.message}`);
}

try {
  require('./rt/electron-rt');
  log('Capacitor loaded');
} catch (e: any) {
  log(`Capacitor error: ${e.message}`);
}

// =====================================================
// DOWNLOAD API
// =====================================================

const downloadAPI = {
  // Get captured m3u8 streams
  getCapturedStreams: async () => {
    try {
      return await ipcRenderer.invoke('get-captured-streams');
    } catch (e: any) {
      console.error('[DOWNLOAD] getCapturedStreams error:', e.message);
      return [];
    }
  },
  
  // Get quality variants for a stream
  getQualityVariants: async (url: string) => {
    try {
      return await ipcRenderer.invoke('get-quality-variants', { url });
    } catch (e: any) {
      console.error('[DOWNLOAD] getQualityVariants error:', e.message);
      return [];
    }
  },
  
  // Start download with specific quality
  startDownload: async (url: string, filename: string, quality?: string) => {
    try {
      return await ipcRenderer.invoke('start-download', { url, filename, quality });
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },
  
  cancelDownload: async () => {
    try {
      return await ipcRenderer.invoke('cancel-download');
    } catch (e: any) {
      return { success: false };
    }
  },
  
  // Downloads list management
  getDownloadsList: async () => {
    try {
      return await ipcRenderer.invoke('get-downloads-list');
    } catch (e: any) {
      return [];
    }
  },
  
  removeDownload: async (id: string, deleteFile: boolean = false) => {
    try {
      return await ipcRenderer.invoke('remove-download', { id, deleteFile });
    } catch (e: any) {
      return { success: false };
    }
  },
  
  clearCompletedDownloads: async () => {
    try {
      return await ipcRenderer.invoke('clear-completed-downloads');
    } catch (e: any) {
      return { success: false };
    }
  },
  
  clearCapturedUrls: async () => {
    try {
      return await ipcRenderer.invoke('clear-captured-urls');
    } catch (e: any) {
      return { success: false };
    }
  },
  
  requestCapturedStreamsPush: async () => {
    try {
      return await ipcRenderer.invoke('request-captured-streams-push');
    } catch (e:any) {
      return { success: false };
    }
  },

  // Event listeners
  onStreamCaptured: (callback: (stream: any) => void) => {
    const handlerCaptured = (_event: any, stream: any) => callback(stream);
    const handlerDetected = (_event: any, stream: any) => callback(stream);
    ipcRenderer.on('stream-captured', handlerCaptured);
    ipcRenderer.on('stream-detected', handlerDetected);
    return () => {
      try { ipcRenderer.removeListener('stream-captured', handlerCaptured); } catch {}
      try { ipcRenderer.removeListener('stream-detected', handlerDetected); } catch {}
    };
  },

  // Full captured streams list (useful for renderer to get all streams at once)
  onCapturedStreamsList: (callback: (streams: any[]) => void) => {
    const handler = (_event: any, streams: any[]) => callback(streams || []);
    ipcRenderer.on('captured-streams-list', handler);
    return () => ipcRenderer.removeListener('captured-streams-list', handler);
  },
  
  onDownloadProgress: (callback: (progress: any) => void) => {
    const handler = (_event: any, progress: any) => callback(progress);
    ipcRenderer.on('download-progress', handler);
    return () => ipcRenderer.removeListener('download-progress', handler);
  },
  
  onDownloadsUpdated: (callback: (downloads: any[]) => void) => {
    const handler = (_event: any, downloads: any[]) => callback(downloads);
    ipcRenderer.on('downloads-updated', handler);
    return () => ipcRenderer.removeListener('downloads-updated', handler);
  },

  // === REELVIEW_AUDIO_BOOST ===
  setAudioGain: async (gain: number) => {
    try {
      return await ipcRenderer.invoke('set-audio-gain', gain);
    } catch (e: any) {
      return { success: false, gain: 1.0, error: e?.message || String(e) };
    }
  },
  getAudioGain: async () => {
    try {
      return await ipcRenderer.invoke('get-audio-gain');
    } catch (e: any) {
      return { gain: 1.0 };
    }
  },
  // === END_REELVIEW_AUDIO_BOOST ===

  // === REELVIEW_OPEN_EXTERNAL ===
  openExternal: async (url: string) => {
    try {
      return await ipcRenderer.invoke('open-external-url', url);
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  },
  // === END_REELVIEW_OPEN_EXTERNAL ===

  getBuildInfo: async () => {
    try {
      return await ipcRenderer.invoke('get-build-info');
    } catch (e:any) {
      return { buildTime: new Date().toISOString() };
    }
  },
};

try {
  (window as any).electronDownload = downloadAPI;
  log('API attached');
} catch (e: any) {
  log(`Attach error: ${e.message}`);
}

log('Preload complete');

// Console forwarding
setTimeout(() => {
  const originalLog = console.log;
  console.log = function(...args: any[]) {
    originalLog.apply(console, args);
    try {
      const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
      ipcRenderer?.send('console-log', { level: 'log', message: msg });
    } catch {}
  };
}, 100);
