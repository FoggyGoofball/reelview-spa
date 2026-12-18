import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'
import os from 'os'

// Determine base URL based on build target
// Set VITE_BASE_URL environment variable for different platforms:
// - GitHub Pages: VITE_BASE_URL=/reelview-spa/
// - Electron/Capacitor: VITE_BASE_URL=./
const base = process.env.VITE_BASE_URL || './'

function getSharedBackupPath(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(appData, 'ReelView', 'reelview-settings-backup.json')
}

function safeParseJson(raw: unknown): Record<string, any> {
  if (typeof raw !== 'string' || !raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function mergeProgressItem(a: any, b: any): any {
  const aTs = Number(a?.last_updated || 0)
  const bTs = Number(b?.last_updated || 0)
  const newer = aTs >= bTs ? a : b
  const older = newer === a ? b : a
  const aS = Number(a?.last_season_watched || 0), aE = Number(a?.last_episode_watched || 0)
  const bS = Number(b?.last_season_watched || 0), bE = Number(b?.last_episode_watched || 0)
  const useB = bS > aS || (bS === aS && bE > aE)
  const bestS = useB ? bS : aS
  const bestE = useB ? bE : aE
  const score = (x: any) => {
    const w = Number(x?.progress?.watched || 0), d = Number(x?.progress?.duration || 0)
    return d > 0 ? w / d : w
  }
  return {
    ...older,
    ...newer,
    id: newer?.id || older?.id,
    title: newer?.title || older?.title,
    type: newer?.type || older?.type,
    poster_path: newer?.poster_path || older?.poster_path,
    progress: score(a) >= score(b) ? a?.progress : b?.progress,
    last_season_watched: bestS > 0 ? String(bestS) : (newer?.last_season_watched || older?.last_season_watched),
    last_episode_watched: bestE > 0 ? String(bestE) : (newer?.last_episode_watched || older?.last_episode_watched),
    last_updated: Math.max(aTs, bTs),
    show_progress: { ...(older?.show_progress || {}), ...(newer?.show_progress || {}) },
  }
}

function mergeSnapshots(baseObj: Record<string, string>, incoming: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...baseObj }
  for (const [k, v] of Object.entries(incoming || {})) {
    if (typeof v !== 'string' || k === 'REELVIEW_OVERLAY_LOGS') continue
    if (k === 'vidLinkProgress') {
      const a = safeParseJson(out[k])
      const b = safeParseJson(v)
      const merged: Record<string, any> = { ...a }
      for (const [id, item] of Object.entries(b)) {
        merged[id] = merged[id] ? mergeProgressItem(merged[id], item) : item
      }
      out[k] = JSON.stringify(merged)
    } else if (k === 'vidLinkWatchlist' || k === 'vidLinkDismissed' || k === 'vidLinkCustomData') {
      out[k] = JSON.stringify({ ...safeParseJson(out[k]), ...safeParseJson(v) })
    } else {
      out[k] = v
    }
  }
  return out
}

function reelviewSharedSyncPlugin(): Plugin {
  return {
    name: 'reelview-shared-sync',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/downloads', (req, res, next) => {
        const reqPath = (req.url || '').split('?')[0].replace(/^\/+/, '')
        const repoRoot = path.resolve(__dirname, '..')
        const targets: Record<string, string[]> = {
          'ReelView-Setup.exe': [
            path.join(repoRoot, 'clients', 'pc', 'dist', 'ReelView Setup 1.1.0.exe'),
            path.join(repoRoot, 'clients', 'pc', 'dist', 'reelview Setup 1.2.exe'),
          ],
          'ReelView.apk': [
            path.join(repoRoot, 'clients', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'Reelview_1.2.apk'),
            path.join(repoRoot, 'clients', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
          ],
        }
        const candidates = targets[reqPath]
        if (!candidates) return next()
        const filePath = candidates.find((p) => fs.existsSync(p))
        if (!filePath) {
          res.statusCode = 404
          res.end('Installer not found on disk')
          return
        }
        const stat = fs.statSync(filePath)
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Content-Length', String(stat.size))
        res.setHeader('Content-Disposition', `attachment; filename="${reqPath}"`)
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        fs.createReadStream(filePath).pipe(res)
      })
      server.middlewares.use('/__reelview_sync', (req, res) => {
        const backupPath = getSharedBackupPath()
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        if (req.method === 'GET') {
          try {
            const raw = fs.existsSync(backupPath) ? fs.readFileSync(backupPath, 'utf-8') : '{}'
            res.end(raw)
          } catch {
            res.end('{}')
          }
          return
        }
        if (req.method === 'POST') {
          let body = ''
          req.on('data', (chunk) => { body += chunk })
          req.on('end', () => {
            try {
              const incoming = JSON.parse(body || '{}')
              const existing = fs.existsSync(backupPath)
                ? JSON.parse(fs.readFileSync(backupPath, 'utf-8'))
                : {}
              const merged = mergeSnapshots(existing, incoming)
              fs.mkdirSync(path.dirname(backupPath), { recursive: true })
              fs.writeFileSync(backupPath, JSON.stringify(merged, null, 2), 'utf-8')
              res.end(JSON.stringify({ ok: true }))
            } catch (e: any) {
              res.statusCode = 500
              res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }))
            }
          })
          return
        }
        res.statusCode = 405
        res.end('{}')
      })
    },
    transformIndexHtml(html) {
      const syncScript = `<script>
(function(){
  try {
    function parseObj(s){ try { var o = JSON.parse(s || '{}'); return o && typeof o === 'object' ? o : {}; } catch(e){ return {}; } }
    function mergeItem(a, b){
      var aTs = Number(a && a.last_updated || 0), bTs = Number(b && b.last_updated || 0);
      var newer = aTs >= bTs ? a : b, older = newer === a ? b : a;
      var aS = Number(a && a.last_season_watched || 0), aE = Number(a && a.last_episode_watched || 0);
      var bS = Number(b && b.last_season_watched || 0), bE = Number(b && b.last_episode_watched || 0);
      var useB = bS > aS || (bS === aS && bE > aE);
      return Object.assign({}, older, newer, {
        last_season_watched: (useB ? bS : aS) > 0 ? String(useB ? bS : aS) : (newer.last_season_watched || older.last_season_watched),
        last_episode_watched: (useB ? bE : aE) > 0 ? String(useB ? bE : aE) : (newer.last_episode_watched || older.last_episode_watched),
        last_updated: Math.max(aTs, bTs),
        show_progress: Object.assign({}, older && older.show_progress || {}, newer && newer.show_progress || {})
      });
    }
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/__reelview_sync', false);
    xhr.send(null);
    if (xhr.status === 200 && xhr.responseText) {
      var shared = parseObj(xhr.responseText);
      Object.keys(shared).forEach(function(k){
        var v = shared[k];
        if (typeof v !== 'string') return;
        var cur = window.localStorage.getItem(k);
        if (k === 'vidLinkProgress') {
          var a = parseObj(cur), b = parseObj(v), m = Object.assign({}, a);
          Object.keys(b).forEach(function(id){ m[id] = m[id] ? mergeItem(m[id], b[id]) : b[id]; });
          window.localStorage.setItem(k, JSON.stringify(m));
        } else if (k === 'vidLinkWatchlist' || k === 'vidLinkDismissed' || k === 'vidLinkCustomData') {
          window.localStorage.setItem(k, JSON.stringify(Object.assign({}, parseObj(cur), parseObj(v))));
        } else if (cur === null) {
          window.localStorage.setItem(k, v);
        }
      });
    }
    var origSet = Storage.prototype.setItem, origRem = Storage.prototype.removeItem, timer = null;
    function pushSync(){
      try {
        var snap = {};
        for (var i = 0; i < window.localStorage.length; i++) {
          var key = window.localStorage.key(i);
          if (key && key !== 'REELVIEW_OVERLAY_LOGS') snap[key] = window.localStorage.getItem(key);
        }
        fetch('/__reelview_sync', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(snap) }).catch(function(){});
      } catch(e){}
    }
    function schedule(){ if (timer) clearTimeout(timer); timer = setTimeout(pushSync, 400); }
    Storage.prototype.setItem = function(k, v){ origSet.call(this, k, v); if (this === window.localStorage) schedule(); };
    Storage.prototype.removeItem = function(k){ origRem.call(this, k); if (this === window.localStorage) schedule(); };
  } catch(e){}
})();
</script>`
      return html.replace('<head>', '<head>\n' + syncScript)
    },
  }
}

export default defineConfig({
  plugins: [react(), reelviewSharedSyncPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3006',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://localhost:3006',
        changeOrigin: true,
      },
      '/api/proxy-stream': {
        target: 'http://localhost:3006',
        changeOrigin: true,
        // Don't proxy WebSocket — this is a streaming endpoint
        ws: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  base,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
