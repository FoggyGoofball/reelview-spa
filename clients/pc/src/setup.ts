import type { CapacitorElectronConfig } from '@capacitor-community/electron';
import {
  CapElectronEventEmitter,
  CapacitorSplashScreen,
  setupCapacitorElectronPlugins,
} from '@capacitor-community/electron';
import chokidar from 'chokidar';
import type { MenuItemConstructorOptions } from 'electron';
import {
  BrowserWindow,
  Menu,
  MenuItem,
  Tray,
  nativeImage,
  ipcMain,
  app,
  session,
  shell,
} from 'electron';
import electronIsDev from 'electron-is-dev';
import { join } from 'path';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import windowStateKeeper from 'electron-window-state';
import { cwd } from 'process';

const PORT = 3000;
let server: http.Server | null = null;

// =====================================================
// FILE LOGGING
// =====================================================
const logFile = path.join(require('os').homedir(), 'reelview-setup.log');

function logToFile(message: string) {
  const timestamp = new Date().toISOString();
  try {
    fs.appendFileSync(logFile, `[${timestamp}] ${message}\n`);
  } catch (e) {}
}

// Simple HTTP server
function startStaticServer(appDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      let url = req.url || '/';
      const [pathname] = url.split('?');
            // REELVIEW_STRIP_BASE_PREFIX
            const cleanPath = pathname.replace(/^\/reelview-spa(?=\/|$)/, '') || '/';
      
      if (cleanPath.endsWith('.txt')) {
        res.writeHead(404);
        res.end();
        return;
      }

      if (path.extname(cleanPath)) {
        let filePath = join(appDir, cleanPath);
        
        if (!filePath.startsWith(appDir)) {
          res.writeHead(403);
          res.end();
          return;
        }

        fs.readFile(filePath, (err, data) => {
          if (err) {
            res.writeHead(404);
            res.end();
            return;
          }

          const ext = path.extname(filePath).toLowerCase();
          const contentTypes: { [key: string]: string } = {
            '.html': 'text/html',
            '.js': 'application/javascript',
            '.css': 'text/css',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.gif': 'image/gif',
            '.svg': 'image/svg+xml',
            '.ico': 'image/x-icon',
            '.woff': 'font/woff',
            '.woff2': 'font/woff2',
          };
          
          res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'application/octet-stream' });
          res.end(data);
        });
        return;
      }

      fs.readFile(join(appDir, 'index.html'), (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end();
          return;
        }

        console.log(`[HTTP Server] Route requested: ${pathname}`);
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(data);
      });
    });

    server.listen(PORT, '127.0.0.1', () => {
      console.log(`? Static server running on http://localhost:${PORT}`);
      resolve();
    }).on('error', reject);
  });
}

const reloadWatcher = {
  debouncer: null as any,
  ready: false,
  watcher: null as any,
};

export function setupReloadWatcher(electronCapacitorApp: ElectronCapacitorApp): void {
  reloadWatcher.watcher = chokidar
    .watch(join(app.getAppPath(), 'app'), {
      ignored: /[/\\]\./,
      persistent: true,
    })
    .on('ready', () => {
      reloadWatcher.ready = true;
    })
    .on('all', () => {
      if (reloadWatcher.ready) {
        clearTimeout(reloadWatcher.debouncer);
        reloadWatcher.debouncer = setTimeout(async () => {
          electronCapacitorApp.getMainWindow().webContents.reload();
          reloadWatcher.ready = false;
          reloadWatcher.debouncer = null;
          reloadWatcher.watcher = null;
          setupReloadWatcher(electronCapacitorApp);
        }, 1500);
      }
    });
}

export class ElectronCapacitorApp {
  private MainWindow: BrowserWindow | null = null;
  private SplashScreen: CapacitorSplashScreen | null = null;
  private TrayIcon: Tray | null = null;
  private CapacitorFileConfig: CapacitorElectronConfig;
  private TrayMenuTemplate: (MenuItem | MenuItemConstructorOptions)[] = [
    new MenuItem({ label: 'Quit App', role: 'quit' }),
  ];
  private AppMenuBarMenuTemplate: (MenuItem | MenuItemConstructorOptions)[] = [
    { role: process.platform === 'darwin' ? 'appMenu' : 'fileMenu' },
    { role: 'viewMenu' },
  ];
  private mainWindowState: any;
  private customScheme: string;

  constructor(
    capacitorFileConfig: CapacitorElectronConfig,
    trayMenuTemplate?: (MenuItemConstructorOptions | MenuItem)[],
    appMenuBarMenuTemplate?: (MenuItemConstructorOptions | MenuItem)[]
  ) {
    this.CapacitorFileConfig = capacitorFileConfig;
    this.customScheme = this.CapacitorFileConfig.electron?.customUrlScheme ?? 'capacitor-electron';

    if (trayMenuTemplate) {
      this.TrayMenuTemplate = trayMenuTemplate;
    }
    if (appMenuBarMenuTemplate) {
      this.AppMenuBarMenuTemplate = appMenuBarMenuTemplate;
    }
  }

  // === REELVIEW_SETTINGS_MIGRATION ===
  private getSettingsBackupPath(): string {
    return join(app.getPath('userData'), 'reelview-settings-backup.json');
  }

  private registerSettingsBackupIpc(): void {
    const backupPath = this.getSettingsBackupPath();
    ipcMain.removeAllListeners('get-settings-backup');
    ipcMain.removeAllListeners('save-settings-backup');

    ipcMain.on('get-settings-backup', (event) => {
      try {
        if (fs.existsSync(backupPath)) {
          event.returnValue = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));
          return;
        }
      } catch (e: any) {
        logToFile(`Failed reading settings backup: ${e?.message || e}`);
      }
      event.returnValue = {};
    });

    ipcMain.on('save-settings-backup', (_event, payload: Record<string, string>) => {
      try {
        if (payload && typeof payload === 'object') {
          fs.writeFileSync(backupPath, JSON.stringify(payload, null, 2), 'utf-8');
        }
      } catch (e: any) {
        logToFile(`Failed writing settings backup: ${e?.message || e}`);
      }
    });
  }

  private async migrateLegacyLocalStorage(): Promise<void> {
    const backupPath = this.getSettingsBackupPath();
    if (fs.existsSync(backupPath)) {
      logToFile('Settings backup already exists; skipping legacy localhost migration.');
      return;
    }

    logToFile('Checking legacy http://localhost:3000 localStorage for settings migration...');
    let hiddenWin: BrowserWindow | null = null;
    try {
      hiddenWin = new BrowserWindow({
        show: false,
        width: 200,
        height: 200,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        },
      });

      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 4000);
        hiddenWin!.webContents.once('did-finish-load', () => {
          clearTimeout(timer);
          resolve();
        });
        hiddenWin!.webContents.once('did-fail-load', () => {
          clearTimeout(timer);
          resolve();
        });
        hiddenWin!.loadURL(`http://localhost:${PORT}`).catch(() => {
          clearTimeout(timer);
          resolve();
        });
      });

      const legacyData: Record<string, string> = await hiddenWin.webContents.executeJavaScript(
        `(() => {
          const out = {};
          try {
            for (let i = 0; i < window.localStorage.length; i++) {
              const k = window.localStorage.key(i);
              if (k) out[k] = window.localStorage.getItem(k);
            }
          } catch (e) {}
          return out;
        })()`
      );

      const keys = Object.keys(legacyData || {});
      if (keys.length > 0) {
        fs.writeFileSync(backupPath, JSON.stringify(legacyData, null, 2), 'utf-8');
        logToFile(`Migrated ${keys.length} localStorage key(s) from localhost:${PORT} to ${backupPath}`);
      } else {
        logToFile('No legacy localhost localStorage keys found.');
      }
    } catch (e: any) {
      logToFile(`Legacy localStorage migration error: ${e?.message || e}`);
    } finally {
      try { hiddenWin?.destroy(); } catch {}
    }
  }

  private async loadMainWindow(thisRef: any) {
    if (!thisRef.MainWindow) return;
    thisRef.registerSettingsBackupIpc();
    await thisRef.migrateLegacyLocalStorage();
    // === REELVIEW_LOCAL_FIRST_GUARD ===
    const preferLocal = process.env.REELVIEW_PREFER_REMOTE === '1' ? false : true;
    const REMOTE_WEB_URL = process.env.REELVIEW_WEB_URL || 'https://foggygoofball.github.io/reelview-spa/';
    let fallbackTriggered = false;
    const triggerLocalFallback = (reason: string) => {
      if (fallbackTriggered) return;
      fallbackTriggered = true;
      logToFile(`Switching to local static server (${reason}).`);
      thisRef.MainWindow?.loadURL(`http://localhost:${PORT}`);
    };
    thisRef.MainWindow.webContents.once('did-fail-load', (_ev: any, code: number, desc: string, url: string, isMain: boolean) => {
      if (isMain === false) return;
      triggerLocalFallback(`did-fail-load ${code} ${desc || ''} ${url || ''}`.trim());
    });
    if (preferLocal) {
      logToFile(`Local-first boot enabled; loading http://localhost:${PORT}`);
      thisRef.MainWindow.loadURL(`http://localhost:${PORT}`);
      return;
    }
    // === END_REELVIEW_LOCAL_FIRST_GUARD ===
    logToFile(`Loading primary web mirror: ${REMOTE_WEB_URL}`);
    thisRef.MainWindow.loadURL(REMOTE_WEB_URL);
  }

  getMainWindow(): BrowserWindow {
    return this.MainWindow!;
  }

  getCustomURLScheme(): string {
    return this.customScheme;
  }

  async init(): Promise<void> {
    // Determine SPA directory candidates and prefer explicit spa/dist when available
    const candidates: { label: string; dir: string }[] = [];
    try {
      const appPath = app.getAppPath();
      candidates.push({ label: 'app (default)', dir: join(appPath, 'app') });
      candidates.push({ label: 'app.getAppPath()/../spa/dist', dir: join(appPath, '..', 'spa', 'dist') });
      candidates.push({ label: 'app.getAppPath()/../../spa/dist', dir: join(appPath, '..', '..', 'spa', 'dist') });
      candidates.push({ label: 'process.cwd()/spa/dist', dir: join(cwd(), 'spa', 'dist') });
      candidates.push({ label: '__dirname/../../spa/dist', dir: join(__dirname, '..', '..', 'spa', 'dist') });
    } catch (e:any) {
      logToFile(`Error computing SPA candidates: ${e?.message || e}`);
    }

    // Log candidates and choose first that exists
    let appDir = join(app.getAppPath(), 'app');
    try {
      logToFile(`app.getAppPath(): ${app.getAppPath()}`);
      for (const c of candidates) {
        try {
          const exists = fs.existsSync(c.dir);
          logToFile(`SPA candidate: ${c.label} => ${c.dir} (exists=${exists})`);
          if (exists) {
            // Prefer an explicit spa/dist directory over the default 'app'
            appDir = c.dir;
            logToFile(`Using SPA dir: ${appDir} (${c.label})`);
            break;
          }
        } catch (err:any) {
          logToFile(`Error checking candidate ${c.dir}: ${err?.message || err}`);
        }
      }

      // Log index.html info if present
      const indexPath = join(appDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        const stat = fs.statSync(indexPath);
        logToFile(`index.html found at ${indexPath} (mtime=${stat.mtime.toISOString()})`);
      } else {
        logToFile(`index.html NOT found at ${indexPath}`);
      }
    } catch (e:any) {
      logToFile(`SPA detection error: ${e?.message || e}`);
    }

    try {
      await startStaticServer(appDir);
    } catch (error) {
      console.error('Failed to start static server:', error);
    }

    const icon = nativeImage.createFromPath(
      join(app.getAppPath(), 'assets', process.platform === 'win32' ? 'appIcon.ico' : 'appIcon.png')
    );
    
    this.mainWindowState = windowStateKeeper({
      defaultWidth: 1000,
      defaultHeight: 800,
    });

    const preloadPath = join(app.getAppPath(), 'build', 'preload.js');
    logToFile(`Preload path: ${preloadPath}`);
    logToFile(`Preload exists: ${fs.existsSync(preloadPath)}`);
    console.log(`[SETUP] Preload path: ${preloadPath}`);
    console.log(`[SETUP] Preload exists: ${fs.existsSync(preloadPath)}`);

    const mainWindow = new BrowserWindow({
      icon,
      show: false,
      x: this.mainWindowState.x,
      y: this.mainWindowState.y,
      width: this.mainWindowState.width,
      height: this.mainWindowState.height,
      fullscreenable: true,
      backgroundColor: '#000000',
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: true,
        contextIsolation: false, // MUST be false for window attachment to work
        sandbox: false,
        webSecurity: false, // Allow loading from localhost with preload
      },
    });

    this.MainWindow = mainWindow;
    this.mainWindowState.manage(this.MainWindow);

    // Log when preload should have run
    this.MainWindow.webContents.on('did-start-loading', () => {
      logToFile('did-start-loading');
    });
    
    this.MainWindow.webContents.on('did-finish-load', () => {
      logToFile('did-finish-load');
      
      // Check if electronDownload exists by executing JS in the page
      this.MainWindow!.webContents.executeJavaScript('typeof window.electronDownload')
        .then((result) => {
          logToFile(`window.electronDownload type: ${result}`);
          console.log(`[SETUP] window.electronDownload type: ${result}`);
        })
        .catch((err) => {
          logToFile(`executeJavaScript error: ${err.message}`);
        });
    });

    // Fullscreen support
    this.MainWindow.webContents.on('enter-html-full-screen', () => {
      this.MainWindow?.setFullScreen(true);
    });
    this.MainWindow.webContents.on('leave-html-full-screen', () => {
      this.MainWindow?.setFullScreen(false);
    });

    // Popup blocking
    this.MainWindow.webContents.setWindowOpenHandler(({ url }) => {
      console.log(`[EVENT] Window open requested: ${url}`);
      if (url.includes('imdb.com')) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    console.log('[SETUP] Window open handler installed - IMDB allowed, all else blocked');

    if (this.CapacitorFileConfig.backgroundColor) {
      this.MainWindow.setBackgroundColor(this.CapacitorFileConfig.electron.backgroundColor);
    }

    this.MainWindow.on('closed', () => {
      if (this.SplashScreen?.getSplashWindow() && !this.SplashScreen.getSplashWindow().isDestroyed()) {
        this.SplashScreen.getSplashWindow().close();
      }
    });

    if (this.CapacitorFileConfig.electron?.trayIconAndMenuEnabled) {
      this.TrayIcon = new Tray(icon);
      this.TrayIcon.on('double-click', () => {
        if (this.MainWindow?.isVisible()) {
          this.MainWindow.hide();
        } else {
          this.MainWindow?.show();
          this.MainWindow?.focus();
        }
      });
      this.TrayIcon.setToolTip(app.getName());
      this.TrayIcon.setContextMenu(Menu.buildFromTemplate(this.TrayMenuTemplate));
    }

    Menu.setApplicationMenu(Menu.buildFromTemplate(this.AppMenuBarMenuTemplate));

    if (this.CapacitorFileConfig.electron?.splashScreenEnabled) {
      this.SplashScreen = new CapacitorSplashScreen({
        imageFilePath: join(
          app.getAppPath(),
          'assets',
          this.CapacitorFileConfig.electron?.splashScreenImageName ?? 'splash.png'
        ),
        windowWidth: 400,
        windowHeight: 400,
      });
      this.SplashScreen.init(this.loadMainWindow, this);
    } else {
      this.loadMainWindow(this);
    }

    setupCapacitorElectronPlugins();

    this.MainWindow.webContents.on('dom-ready', () => {
      console.log('[MAIN] DOM Ready - window will now be shown');
      logToFile('dom-ready');
      
      if (this.CapacitorFileConfig.electron?.splashScreenEnabled) {
        this.SplashScreen?.getSplashWindow().hide();
      }
      if (!this.CapacitorFileConfig.electron?.hideMainWindowOnLaunch) {
        this.MainWindow?.show();
        console.log('[MAIN] ? Window shown');
      }
      
      setTimeout(() => {
        CapElectronEventEmitter.emit('CAPELECTRON_DeeplinkListenerInitialized', '');
      }, 400);
    });
  }
}

app.on('before-quit', () => {
  if (server) server.close();
});

export function setupContentSecurityPolicy(customScheme: string): void {
  // === REELVIEW_VIXSRC_HEADER_BYPASS ===
  // Keep play.xpass.top service worker intact (required for HLS segment proxy)

session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*.vixsrc.to/*', '*://vixsrc.to/*'] },
    (details, callback) => {
      const headers = { ...details.requestHeaders };
      const reqUrl = String(details.url || '').toLowerCase();
      const isXpass = reqUrl.includes('xpass.top');
      const targetOrigin = isXpass ? 'https://play.xpass.top' : 'https://vixsrc.to';
      const targetReferer = targetOrigin + '/';
      let hasReferer = false;

      for (const key of Object.keys(headers)) {
        const low = key.toLowerCase();
        if (low === 'referer' && typeof headers[key] === 'string') {
          hasReferer = true;
          if (
            headers[key].includes('github.io') ||
            headers[key].includes('localhost') ||
            headers[key].includes('127.0.0.1')
          ) {
            headers[key] = targetReferer;
          }
        }
        if (low === 'origin' && typeof headers[key] === 'string') {
          if (
            headers[key].includes('github.io') ||
            headers[key].includes('localhost') ||
            headers[key].includes('127.0.0.1')
          ) {
            headers[key] = targetOrigin;
          }
        }
        if (low === 'user-agent' && typeof headers[key] === 'string') {
          headers[key] = headers[key]
            .replace(/\s*Electron\/[\d.]+/gi, '')
            .replace(/\s*reelview\/[\d.]+/gi, '');
        }
      }
      if (!hasReferer) {
        headers['Referer'] = targetReferer;
      }
      callback({ requestHeaders: headers });
    }
  );
  // === END_REELVIEW_VIXSRC_HEADER_BYPASS ===

  // === REELVIEW_VIXSRC_ADBLOCK ===
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["*://*.popads.net/*", "*://*.popcash.net/*", "*://*.propellerads.com/*", "*://*.adsterra.com/*", "*://*.doubleclick.net/*", "*://*.googlesyndication.com/*", "*://*.exoclick.com/*", "*://*.juicyads.com/*", "*://*.trafficjunky.com/*", "*://*.onclickperformance.com/*", "*://*.acscdn.com/*", "*://*.highperformanceformat.com/*", "*://*.topcreativeformat.com/*", "*://*.effectivegatecpm.com/*", "*://*.profitablegatecpm.com/*", "*://*.lijit.com/*", "*://*.sharethis.com/*", "*://*.intentiq.com/*", "*://mc.yandex.com/*", "*://*.yandex.ru/*", "*://*.histats.com/*"] },
    (_details, callback) => {
      callback({ cancel: true });
    }
  );
  // === END_REELVIEW_VIXSRC_ADBLOCK ===
    const electron = require('electron');
    // === REELVIEW_NAV_GUARD ===
    (() => {
        const fsMod = require('fs');
        const pathMod = require('path');
        const osMod = require('os');
        const navLog = pathMod.join(osMod.homedir(), 'reelview-vixsrc-dom.log');
        const logNav = (m) => { try { fsMod.appendFileSync(navLog, new Date().toISOString() + ' ' + m + osMod.EOL, 'utf-8'); } catch (_e) {} };
        const allowed = (u) => {
            if (!u) return true;
            const s = String(u).toLowerCase();
            return s.startsWith('about:') || s.startsWith('blob:') || s.startsWith('data:')
                || s.includes('foggygoofball.github.io') || s.startsWith('http://127.0.0.1')
                || s.startsWith('http://localhost:') || s.includes('vixsrc.to') || s.includes('xpass.top');
        };
        electron.app.on('web-contents-created', (_ev, wc) => {
            try {
                wc.on('will-navigate', (ev, url) => {
                    if (!allowed(url)) { ev.preventDefault(); logNav('[NAV_BLOCKED] will-navigate => ' + String(url).slice(0, 180)); }
                });
                if (wc.on) {
                    wc.on('will-frame-navigate', (ev) => {
                        const u = (ev && (ev.url || (ev.frame && ev.frame.url))) || '';
                        if (u && String(u).toLowerCase().includes('xpass.top')) return;
                        if (u && !allowed(u)) { ev.preventDefault(); logNav('[FRAME_NAV_BLOCKED] => ' + String(u).slice(0, 180)); }
                    });
                }
            } catch (e) { logNav('[NAV_GUARD_ERR] ' + (e && e.message || e)); }
        });
    })();
    // === END_REELVIEW_NAV_GUARD ===
    // === REELVIEW_VIXSRC_DOM_INSPECTOR ===
    (() => {
        const fsMod = require('fs');
        const pathMod = require('path');
        const osMod = require('os');
        const domLog = pathMod.join(osMod.homedir(), 'reelview-vixsrc-dom.log');
        const logDom = (m) => { try { fsMod.appendFileSync(domLog, new Date().toISOString() + ' ' + m + osMod.EOL, 'utf-8'); } catch (_e) {} };
        const probeCode = Buffer.from('KGZ1bmN0aW9uICgpIHsKICB0cnkgewogICAgY29uc3QgaHJlZiA9IGxvY2F0aW9uLmhyZWYgfHwgJyc7CiAgICBpZiAoL2xpaml0XC5jb218c2hhcmV0aGlzXC5jb218aW50ZW50aXFcLmNvbXxvcHRpbWl6ZWx5fHBsYXJpdW0vaS50ZXN0KGhyZWYpKSB7CiAgICAgIHJldHVybiBKU09OLnN0cmluZ2lmeSh7IHNraXBwZWRUcmFja2VyOiB0cnVlLCBocmVmOiBocmVmLnNsaWNlKDAsIDgwKSB9KTsKICAgIH0KICAgIGNvbnN0IHN0eWxlSWQgPSAncnYtcm9ib3Qtb3ZlcmxheS1oaWRlJzsKICAgIGxldCBzdCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKHN0eWxlSWQpOwogICAgaWYgKCFzdCkgewogICAgICBzdCA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3N0eWxlJyk7CiAgICAgIHN0LmlkID0gc3R5bGVJZDsKICAgICAgc3QudGV4dENvbnRlbnQgPSAnW2NsYXNzKj0iX19kZXNjIl06bm90KDpoYXModmlkZW8pKSxbaWRePSJjb250YWluZXItIl1bc3R5bGUqPSJ6LWluZGV4Il06bm90KDpoYXModmlkZW8pKSxkaWFsb2dbb3Blbl06bm90KDpoYXModmlkZW8pKXtkaXNwbGF5Om5vbmUhaW1wb3J0YW50O3BvaW50ZXItZXZlbnRzOm5vbmUhaW1wb3J0YW50O30nOwogICAgICAoZG9jdW1lbnQuaGVhZCB8fCBkb2N1bWVudC5kb2N1bWVudEVsZW1lbnQpLmFwcGVuZENoaWxkKHN0KTsKICAgIH0KICAgIGNvbnN0IGhpZGRlbiA9IFtdOwogICAgY29uc3Qgbm9kZXMgPSBkb2N1bWVudC5xdWVyeVNlbGVjdG9yQWxsKCdkaXYsIHNlY3Rpb24sIGFzaWRlLCBkaWFsb2csIFtyb2xlPSJkaWFsb2ciXSwgaWZyYW1lJyk7CiAgICBmb3IgKGNvbnN0IGVsIG9mIG5vZGVzKSB7CiAgICAgIGlmIChlbC50YWdOYW1lID09PSAnVklERU8nIHx8IGVsLnRhZ05hbWUgPT09ICdDQU5WQVMnKSBjb250aW51ZTsKICAgICAgaWYgKGVsLnF1ZXJ5U2VsZWN0b3IgJiYgZWwucXVlcnlTZWxlY3RvcigndmlkZW8sIGNhbnZhcycpKSBjb250aW51ZTsKICAgICAgY29uc3QgY3MgPSBnZXRDb21wdXRlZFN0eWxlKGVsKTsKICAgICAgY29uc3QgeiA9IHBhcnNlSW50KGNzLnpJbmRleCwgMTApIHx8IDA7CiAgICAgIGNvbnN0IHIgPSBlbC5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTsKICAgICAgY29uc3QgdHh0ID0gKGVsLmlubmVyVGV4dCB8fCAnJykucmVwbGFjZSgvXHMrL2csICcgJykudHJpbSgpOwogICAgICBjb25zdCBpc0NoYWxsZW5nZSA9IC9yb2JvdHxjYXB0Y2hhfHZlcmlmeXxodW1hbnxjaGFsbGVuZ2V8c3BvcnRzIGJldHRpbmcvaS50ZXN0KHR4dCk7CiAgICAgIGNvbnN0IGlzSGlnaE92ZXJsYXkgPSAoY3MucG9zaXRpb24gPT09ICdmaXhlZCcgfHwgY3MucG9zaXRpb24gPT09ICdhYnNvbHV0ZScpICYmIHogPj0gNTAwICYmIHIud2lkdGggPj0gMTIwICYmIHIuaGVpZ2h0ID49IDgwOwogICAgICBpZiAoaXNDaGFsbGVuZ2UgfHwgaXNIaWdoT3ZlcmxheSkgewogICAgICAgIGNvbnN0IHZ3ID0gd2luZG93LmlubmVyV2lkdGggfHwgMTI4MDsKICAgICAgICBjb25zdCB2aCA9IHdpbmRvdy5pbm5lckhlaWdodCB8fCA3MjA7CiAgICAgICAgaWYgKHIud2lkdGggPj0gdncgKiAwLjk4ICYmIHIuaGVpZ2h0ID49IHZoICogMC45OCAmJiAhaXNDaGFsbGVuZ2UpIGNvbnRpbnVlOwogICAgICAgIGVsLnN0eWxlLnNldFByb3BlcnR5KCdkaXNwbGF5JywgJ25vbmUnLCAnaW1wb3J0YW50Jyk7CiAgICAgICAgZWwuc3R5bGUuc2V0UHJvcGVydHkoJ3BvaW50ZXItZXZlbnRzJywgJ25vbmUnLCAnaW1wb3J0YW50Jyk7CiAgICAgICAgaGlkZGVuLnB1c2goeyB0YWc6IGVsLnRhZ05hbWUsIHosIHc6IE1hdGgucm91bmQoci53aWR0aCksIGg6IE1hdGgucm91bmQoci5oZWlnaHQpLCB0ZXh0OiB0eHQuc2xpY2UoMCwgNjApIH0pOwogICAgICB9CiAgICB9CiAgICBpZiAoIWhpZGRlbi5sZW5ndGggJiYgIWRvY3VtZW50LnF1ZXJ5U2VsZWN0b3IoJ3ZpZGVvJykpIHJldHVybiAnJzsKICAgIHJldHVybiBKU09OLnN0cmluZ2lmeSh7IGhyZWY6IGhyZWYuc2xpY2UoMCwgMTAwKSwgaGFzVmlkZW86ICEhZG9jdW1lbnQucXVlcnlTZWxlY3RvcigndmlkZW8nKSwgaGlkZGVuQ291bnQ6IGhpZGRlbi5sZW5ndGgsIGhpZGRlbjogaGlkZGVuLnNsaWNlKDAsIDgpIH0pOwogIH0gY2F0Y2ggKGUpIHsKICAgIHJldHVybiAnRVJSOiAnICsgU3RyaW5nKGUpOwogIH0KfSkoKTs=', 'base64').toString('utf8');
        logDom('[MAIN_HOOK_LOADED] hasWebFrameMain=' + String(!!(electron.webFrameMain)));
        // === REELVIEW_VIXSRC_ADBLOCK ===
        try {
            const blockRe = /(optimizely|plarium|doubleclick|googlesyndication|googletagmanager|histats|popads|exoclick|juicyads|propellerads|adsterra|rtbbhub|prwave|lijit\.com|sharethis\.com|intentiq\.com|cdn-cgi\/rum)/i;
            electron.session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
                const u = details.url || '';
                if (blockRe.test(u)) { logDom('[ADBLOCK] ' + u.slice(0, 120)); cb({ cancel: true }); return; }
                cb({});
            });
        } catch (e) { logDom('[ADBLOCK_ERR] ' + (e && e.message || e)); }
        const seen = new Set();
        const walk = (f) => {
            if (!f || (f.isDestroyed && f.isDestroyed())) return;
            const u = f.url || '';
            if (u && !u.includes('foggygoofball.github.io') && !u.startsWith('http://127.0.0.1') && !u.startsWith('http://localhost:3000')) {
                const key = u.slice(0, 120);
                if (!seen.has(key)) { seen.add(key); logDom('[FRAME_URL] ' + u.slice(0, 160)); }
                if (f.executeJavaScript && !/xpass\.top|lijit\.com|sharethis\.com|intentiq\.com/i.test(u)) {
                    f.executeJavaScript(probeCode).then((r) => {
                        if (r) { logDom('[ROBOT_PROBE] ' + u.slice(0, 100) + ' => ' + String(r).slice(0, 320)); }
                    }).catch((e) => logDom('[PROBE_ERR] ' + u.slice(0, 100) + ' => ' + (e && e.message || e)));
                }
            }
            try { for (const ch of (f.frames || [])) walk(ch); } catch (_e) {}
        };
        electron.app.on('web-contents-created', (_ev, wc) => {
            wc.on('did-frame-finish-load', () => setTimeout(() => { try { if (wc.mainFrame) walk(wc.mainFrame); } catch (_e) {} }, 1200));
        });
        setInterval(() => {
            try {
                for (const wc of electron.webContents.getAllWebContents()) {
                    if (wc.mainFrame) walk(wc.mainFrame);
                }
            } catch (_e) {}
        }, 3000);
    })();
    // === END_REELVIEW_VIXSRC_DOM_INSPECTOR ===


  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders } });
  });
}

// === REELVIEW_AUDIO_BOOST ===
(() => {
  const electronMod = require('electron');
  let currentAudioGain = 1.0;

  const buildGainScript = (gain: number) => `(() => {
    try {
      const targetGain = Math.max(1.0, Math.min(4.0, Number(${Number(gain).toFixed(3)}) || 1.0));
      window.__rvAudioGain = targetGain;
      const attach = (el) => {
        if (!el) return;
        if (el.__rvGainNode) {
          try { el.__rvGainNode.gain.value = targetGain; } catch {}
          try { if (el.__rvAudioCtx && el.__rvAudioCtx.state === 'suspended') el.__rvAudioCtx.resume(); } catch {}
          return;
        }
        if (targetGain <= 1.01) return;
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          const ctx = window.__rvSharedAudioCtx || (window.__rvSharedAudioCtx = new AC());
          const src = ctx.createMediaElementSource(el);
          const gainNode = ctx.createGain();
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -6;
          comp.knee.value = 18;
          comp.ratio.value = 12;
          comp.attack.value = 0.003;
          comp.release.value = 0.2;
          gainNode.gain.value = targetGain;
          src.connect(gainNode);
          gainNode.connect(comp);
          comp.connect(ctx.destination);
          el.__rvAudioCtx = ctx;
          el.__rvGainNode = gainNode;
          const resume = () => { try { if (ctx.state === 'suspended') ctx.resume(); } catch {} };
          el.addEventListener('play', resume, { passive: true });
          resume();
        } catch {}
      };
      const scan = () => {
        document.querySelectorAll('video, audio').forEach(attach);
      };
      scan();
      if (!window.__rvAudioObserver) {
        window.__rvAudioObserver = new MutationObserver(() => scan());
        if (document.documentElement) {
          window.__rvAudioObserver.observe(document.documentElement, { childList: true, subtree: true });
        }
      }
    } catch {}
  })();`;

  const isBlockedFrameUrl = (_u: string) => false;
  const applyToFrameTree = (frame: any, gain: number) => {
    if (!frame || (frame.isDestroyed && frame.isDestroyed())) return;
    if (isBlockedFrameUrl(frame.url)) return;
    try {
      if (frame.executeJavaScript) {
        frame.executeJavaScript(buildGainScript(gain)).catch(() => {});
      }
    } catch {}
    try {
      for (const child of frame.frames || []) {
        applyToFrameTree(child, gain);
      }
    } catch {}
  };

  const applyToAllWindows = (gain: number) => {
    try {
      for (const win of electronMod.BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && win.webContents?.mainFrame) {
          applyToFrameTree(win.webContents.mainFrame, gain);
        }
      }
    } catch {}
  };

  electronMod.ipcMain.removeHandler('set-audio-gain');
  electronMod.ipcMain.removeHandler('get-audio-gain');

  electronMod.ipcMain.handle('set-audio-gain', async (_ev: any, rawGain: any) => {
    const g = Math.max(1.0, Math.min(4.0, Number(rawGain) || 1.0));
    currentAudioGain = g;
    applyToAllWindows(g);
    return { success: true, gain: g };
  });

  electronMod.ipcMain.handle('get-audio-gain', async () => {
    return { gain: currentAudioGain };
  });

  // === REELVIEW_OPEN_EXTERNAL ===
  electronMod.ipcMain.removeHandler('open-external-url');
  electronMod.ipcMain.handle('open-external-url', async (_ev: any, rawUrl: any) => {
    try {
      const u = typeof rawUrl === 'string' ? rawUrl.trim() : '';
      if (!/^https?:\/\//i.test(u)) {
        return { success: false, error: 'Invalid URL protocol' };
      }
      await electronMod.shell.openExternal(u);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });
  // === END_REELVIEW_OPEN_EXTERNAL ===

  electronMod.app.on('web-contents-created', (_ev: any, wc: any) => {
    try {
      wc.on('did-frame-finish-load', (_e: any, _isMain: boolean, pid: number, rid: number) => {
        if (currentAudioGain <= 1.01) return;
        if (isBlockedFrameUrl(wc.getURL?.() || '')) return;
        setTimeout(() => {
          try {
            const frame = electronMod.webFrameMain?.fromId(pid, rid);
            if (frame) applyToFrameTree(frame, currentAudioGain);
          } catch {}
        }, 600);
      });
    } catch {}
  });
})();
// === END_REELVIEW_AUDIO_BOOST ===


// === REELVIEW_XPASS_DIAG ===
(() => {
  const electronDiag = require('electron');
  const fsDiag = require('fs');
  const pathDiag = require('path');
  const osDiag = require('os');
  const diagPath = pathDiag.join(osDiag.homedir(), 'reelview-xpass-debug.log');
  const logDiag = (msg) => {
    try {
      fsDiag.appendFileSync(diagPath, `${new Date().toISOString()} ${msg}${osDiag.EOL}`, 'utf-8');
    } catch (_e) {}
  };

  electronDiag.app.whenReady().then(() => {
    try {
      const ses = electronDiag.session.defaultSession;
      ses.webRequest.onBeforeRedirect((details) => {
        const u = String(details.url || '');
        const r = String(details.redirectURL || '');
        if (/xpass|vixsrc/i.test(u + r)) {
          logDiag(`[REDIR ${details.statusCode}] ${u.slice(0, 120)} -> ${r.slice(0, 120)}`);
        }
      });
      ses.webRequest.onCompleted((details) => {
        const u = String(details.url || '');
        if (/xpass|vixsrc|embed|player|m3u8/i.test(u)) {
          logDiag(`[DONE ${details.statusCode}] ${details.resourceType} ${u.slice(0, 150)}`);
        }
      });
      ses.webRequest.onErrorOccurred((details) => {
        const u = String(details.url || '');
        if (/xpass|vixsrc|embed|player|m3u8/i.test(u)) {
          logDiag(`[NET_ERR] ${details.error} ${details.resourceType} ${u.slice(0, 150)}`);
        }
      });
    } catch (e) {
      logDiag(`[SES_ERR] ${e && e.message || e}`);
    }
  });

  electronDiag.app.on('web-contents-created', (_ev, wc) => {
    try {
      wc.on('will-frame-navigate', (ev) => {
        const u = String((ev && (ev.url || (ev.frame && ev.frame.url))) || '');
        if (/xpass|vixsrc/i.test(u)) {
          logDiag(`[WILL_FRAME_NAV] defaultPrevented=${Boolean(ev && ev.defaultPrevented)} url=${u.slice(0, 160)}`);
        }
      });
      wc.on('did-frame-finish-load', (_e, isMain) => {
        const mf = wc.mainFrame;
        const urls = [];
        const walk = (f) => {
          if (!f) return;
          if (f.url) urls.push(String(f.url).slice(0, 120));
          try { for (const c of (f.frames || [])) walk(c); } catch (_e) {}
        };
        walk(mf);
        if (urls.some((u) => /xpass|vixsrc/i.test(u))) {
          logDiag(`[FRAMES main=${isMain}] ${urls.join(' | ').slice(0, 320)}`);
        }
      });
      wc.on('frame-created', (details) => {
        try {
          const pu = String((details && details.parentFrame && details.parentFrame.url) || '');
          if (/xpass|vixsrc|localhost|127\.0\.0\.1/i.test(pu)) {
            logDiag(`[FRAME_CREATED] parent=${pu.slice(0, 120)}`);
          }
        } catch (_e) {}
      });
      wc.on('console-message', (_e, level, message, _line, sourceId) => {
        const s = String(message || '') + ' ' + String(sourceId || '');
        if (/xpass|unload|abort|blocked|captcha|robot|turnstile|cf-|error/i.test(s) && level >= 1) {
          logDiag(`[CONSOLE L${level}] ${String(sourceId || '').slice(0, 80)} ${String(message || '').slice(0, 180)}`);
        }
      });
      wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
        logDiag(`[FAIL_LOAD] main=${isMain} code=${code} desc=${desc} url=${String(url || '').slice(0, 160)}`);
      });
    } catch (_e) {}
  });
})();
// === END_REELVIEW_XPASS_DIAG ===
