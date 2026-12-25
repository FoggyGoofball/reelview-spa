package com.reelview.app;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import android.os.Message;
import android.util.Log;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.view.View;
import android.view.WindowManager;
import okhttp3.OkHttpClient;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "MainActivity";
    
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // CRITICAL: Initialize HLS interceptor BEFORE Capacitor bridge loads
        // This ensures all HTTP requests are intercepted at network level
        initializeHttpInterceptor();
        
        // Register plugins BEFORE super.onCreate() - CRITICAL
        registerPlugin(HLSDownloaderPlugin.class);
        registerPlugin(AudioBoostPlugin.class);
        registerPlugin(ExternalBrowserPlugin.class);
        
        super.onCreate(savedInstanceState);
        
        // Enable immersive fullscreen mode
        enableImmersiveMode();
        
        Log.d(TAG, "? MainActivity.onCreate() - Plugins registered, immersive mode enabled");
        
        // Register WebViewClient IMMEDIATELY in onCreate - CRITICAL for ad blocking
        // This MUST happen before any URLs are loaded
        registerWebViewClientNow();
        applyPopupJailingNow();
        startOtaMirrorSync();
    }

    // === REELVIEW_ANDROID_OTA_SYNC ===
    private static final String OTA_MIRROR_BASE = "https://foggygoofball.github.io/reelview-spa/";

    private void startOtaMirrorSync() {
        new Thread(() -> {
            try {
                java.io.File otaDir = new java.io.File(getFilesDir(), "ota_web");
                java.io.File versionFile = new java.io.File(otaDir, "version.txt");
                java.io.File indexFile = new java.io.File(otaDir, "index.html");

                String versionJson = fetchHttpString(OTA_MIRROR_BASE + "version.json?t=" + System.currentTimeMillis());
                if (versionJson == null || versionJson.isEmpty()) return;

                java.util.regex.Matcher vm = java.util.regex.Pattern
                    .compile("\"updatedAt\"\\s*:\\s*\"([^\"]+)\"")
                    .matcher(versionJson);
                String remoteUpdatedAt = vm.find() ? vm.group(1).trim() : "";
                if (remoteUpdatedAt.isEmpty()) return;

                if (versionFile.exists() && indexFile.exists()) {
                    String localUpdatedAt = new String(
                        java.nio.file.Files.readAllBytes(versionFile.toPath()),
                        java.nio.charset.StandardCharsets.UTF_8
                    ).trim();
                    if (remoteUpdatedAt.equals(localUpdatedAt)) {
                        Log.d(TAG, "[OTA] Localhost mirror already up to date (" + remoteUpdatedAt + ")");
                        return;
                    }
                }

                String rawHtml = fetchHttpString(OTA_MIRROR_BASE + "index.html?t=" + System.currentTimeMillis());
                if (rawHtml == null || !rawHtml.contains("<div id=\"root\"")) return;

                java.io.File tmpDir = new java.io.File(getFilesDir(), "ota_web_tmp");
                deleteRecursive(tmpDir);
                tmpDir.mkdirs();

                java.util.regex.Matcher am = java.util.regex.Pattern
                    .compile("(?:(?:/reelview-spa/|\\./)?)(assets/[A-Za-z0-9._-]+\\.(?:js|css|woff2?|ttf|svg|png|json))")
                    .matcher(rawHtml);
                java.util.LinkedHashSet<String> assets = new java.util.LinkedHashSet<>();
                while (am.find()) {
                    assets.add(am.group(1));
                }

                int downloadedAssets = 0;
                for (String rel : assets) {
                    java.io.File outAsset = new java.io.File(tmpDir, rel);
                    if (outAsset.getParentFile() != null) outAsset.getParentFile().mkdirs();
                    if (downloadHttpFile(OTA_MIRROR_BASE + rel, outAsset)) {
                        downloadedAssets++;
                    }
                }

                if (downloadedAssets == 0) {
                    deleteRecursive(tmpDir);
                    return;
                }

                downloadHttpFile(OTA_MIRROR_BASE + "stream-worker.js", new java.io.File(tmpDir, "stream-worker.js"));
                java.nio.file.Files.write(
                    new java.io.File(tmpDir, "version.json").toPath(),
                    versionJson.getBytes(java.nio.charset.StandardCharsets.UTF_8)
                );

                String rewrittenHtml = rawHtml
                    .replace("\"/reelview-spa/assets/", "\"/assets/")
                    .replace("'/reelview-spa/assets/", "'/assets/");
                java.nio.file.Files.write(
                    new java.io.File(tmpDir, "index.html").toPath(),
                    rewrittenHtml.getBytes(java.nio.charset.StandardCharsets.UTF_8)
                );
                java.nio.file.Files.write(
                    new java.io.File(tmpDir, "version.txt").toPath(),
                    remoteUpdatedAt.getBytes(java.nio.charset.StandardCharsets.UTF_8)
                );

                deleteRecursive(otaDir);
                if (tmpDir.renameTo(otaDir)) {
                    Log.d(TAG, "[OTA] Updated localhost mirror to " + remoteUpdatedAt + " (" + downloadedAssets + " asset(s))");
                    runOnUiThread(() -> {
                        try {
                            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                            if (wv != null) wv.reload();
                        } catch (Exception ignored) {}
                    });
                }
            } catch (Exception e) {
                Log.w(TAG, "[OTA] Mirror sync skipped: " + e.getMessage());
            }
        }, "ReelView-OTA-Sync").start();
    }

    private String fetchHttpString(String urlStr) {
        java.net.HttpURLConnection conn = null;
        try {
            conn = (java.net.HttpURLConnection) new java.net.URL(urlStr).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (conn.getResponseCode() != 200) return null;
            java.io.InputStream in = conn.getInputStream();
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) baos.write(buf, 0, n);
            in.close();
            return baos.toString("UTF-8");
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean downloadHttpFile(String urlStr, java.io.File dest) {
        java.net.HttpURLConnection conn = null;
        try {
            conn = (java.net.HttpURLConnection) new java.net.URL(urlStr).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(15000);
            if (conn.getResponseCode() != 200) return false;
            java.io.InputStream in = conn.getInputStream();
            java.io.FileOutputStream out = new java.io.FileOutputStream(dest);
            byte[] buf = new byte[8192];
            int n;
            long total = 0;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                total += n;
            }
            out.close();
            in.close();
            return total > 0;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void deleteRecursive(java.io.File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            java.io.File[] children = f.listFiles();
            if (children != null) {
                for (java.io.File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }

    private void applyPopupJailingNow() {
        try {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) return;

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setSupportMultipleWindows(false);
            // === REELVIEW_LOW_END_TABLET_OPT ===
            settings.setGeolocationEnabled(false);
            settings.setDatabaseEnabled(false);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                settings.setSafeBrowsingEnabled(false);
                webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }

            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                    Log.w(TAG, "[AD-JAIL] Blocked popup window creation (onCreateWindow)");
                    return false;
                }
            });

            Log.d(TAG, "? Popup jailing configured (no JS popup windows, no multiple windows)");
        } catch (Exception e) {
            Log.e(TAG, "Error applying popup jailing: " + e.getMessage());
        }
    }
    
    /**
     * Initialize HTTP interceptor for HLS stream capture
     * This is called BEFORE the bridge loads to ensure all requests are intercepted
     */
    private void initializeHttpInterceptor() {
        try {
            OkHttpClient client = ReelViewHttpClientFactory.createClient(this);
            Log.d(TAG, "? HTTP interceptor initialized - will capture HLS streams at network level");
        } catch (Exception e) {
            Log.e(TAG, "Error initializing HTTP interceptor: " + e.getMessage());
        }
    }
    
    private void registerWebViewClientNow() {
        try {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null && getBridge() != null) {
                webView.setWebViewClient(new ReelViewWebViewClient(getBridge()));
                Log.d(TAG, "? ReelViewWebViewClient registered IMMEDIATELY in onCreate");
            } else {
                Log.w(TAG, "? WebView not ready in onCreate, will retry in onResume");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error registering WebViewClient in onCreate: " + e.getMessage());
        }
    }
    
    private void enableImmersiveMode() {
        getWindow().setFlags(
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
        );
        
        View decorView = getWindow().getDecorView();
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        
        decorView.setSystemUiVisibility(flags);
        Log.d(TAG, "? Immersive fullscreen mode flags applied");
    }
    
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        
        if (hasFocus) {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        }
    }
    
    @Override
    public void onResume() {
        super.onResume();
        Log.d(TAG, "? MainActivity.onResume()");
        
        enableImmersiveMode();
        
        // Re-register WebViewClient if not already done (fallback)
        try {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null && getBridge() != null) {
                // Re-apply WebViewClient to ensure it's active
                webView.setWebViewClient(new ReelViewWebViewClient(getBridge()));
                applyPopupJailingNow();
                Log.d(TAG, "? ReelViewWebViewClient re-registered in onResume");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error in onResume WebViewClient setup: " + e.getMessage());
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_RUNNING_LOW || level == TRIM_MEMORY_UI_HIDDEN) {
            try {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    webView.clearCache(false); // Flush RAM cache only; keep disk cache intact
                    Log.d(TAG, "[LOW-END] Flushed WebView RAM cache on trim level " + level);
                }
            } catch (Exception ignored) {}
        }
    }
}
