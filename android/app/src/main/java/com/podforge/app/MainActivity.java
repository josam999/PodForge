package com.podforge.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.IOException;
import java.io.InputStream;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Map;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

/**
 * The shell. The site's own files travel inside the APK under assets/www and are
 * served to the WebView from a private origin, so the app opens and works with
 * no network at all; only the catalogue, search and stream URLs go out to the
 * network. The floating bubble lives in OverlayService and talks to the page
 * through {@link #sendCommand(String)}.
 */
public class MainActivity extends AppCompatActivity {

    /* The private origin the bundled files are served from. It is not a real
       host: every request to it is answered from assets/www, and a request with
       no file behind it fails instead of reaching the network. */
    private static final String APP_ORIGIN = "https://app.forge.local";
    private static final String HOME = APP_ORIGIN + "/index.html";
    private static final String ASSET_ROOT = "www";
    private static final int REQ_OVERLAY = 71;
    private static final int REQ_NOTIF = 72;

    private static WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        /* the shell only ever loads the site over https: no file:// and no
           content:// page has any business running with this bridge attached */
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest req) {
                Uri u = req.getUrl();
                /* Only this one site may run inside the WebView, because this
                   WebView carries the bridge. The host is shared: every other
                   project published under the same account lives on the same
                   origin, and any page there would get the bridge and the same
                   localStorage as this one. The path, not the host, is the line.
                   The decision is made by SiteUrl on the raw string, because
                   Android's Uri and Chromium's parser do not read a hostile URL
                   the same way. */
                if (u != null && isAppOrigin(u.toString())) return false;
                if (u != null && SiteUrl.allowed(u.toString())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) { }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u == null || !isAppOrigin(u.toString())) return null;
                return asset(u.getPath());
            }
        });
        web.addJavascriptInterface(new Bridge(), "PodForgeApp");
        web.loadUrl(HOME);
        web.postDelayed(new Runnable() {
            @Override public void run() {
                web.evaluateJavascript("(function(){return !!(window.__pfBridge)})()", value -> {
                    boolean alive = value != null && value.contains("true");
                    OverlayService.setBridgeAlive(alive);
                    android.util.Log.i("PodForge", "page bridge present: " + alive);
                });
            }
        }, 6000);

        askNotifications();
    }

    /* ------------------------------------------------------------------ */
    /* The app's own files                                                 */
    /* ------------------------------------------------------------------ */

    private static boolean isAppOrigin(String raw) {
        return raw != null && raw.startsWith(APP_ORIGIN + "/");
    }

    private WebResourceResponse asset(String rawPath) {
        String path = rawPath == null ? "" : rawPath;
        try {
            path = URLDecoder.decode(path, "UTF-8");
        } catch (Exception ignored) {
        }
        if (path.isEmpty() || path.equals("/")) path = "/index.html";
        if (path.contains("..")) return notFound();
        String rel = path.startsWith("/") ? path.substring(1) : path;
        InputStream in = openAsset(rel);
        if (in == null) in = openAsset(rel + "/index.html");
        if (in == null) return notFound();
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        return new WebResourceResponse(mimeOf(rel), "utf-8", 200, "OK", headers, in);
    }

    private InputStream openAsset(String rel) {
        try {
            return getAssets().open(ASSET_ROOT + "/" + rel);
        } catch (IOException e) {
            return null;
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null,
                new java.io.ByteArrayInputStream(new byte[0]));
    }

    private static String mimeOf(String rel) {
        String p = rel.toLowerCase();
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".webmanifest") || p.endsWith(".map")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".otf")) return "font/otf";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".m4a")) return "audio/mp4";
        if (p.endsWith(".ogg")) return "audio/ogg";
        if (p.endsWith(".wav")) return "audio/wav";
        if (p.endsWith(".mp4")) return "video/mp4";
        if (p.endsWith(".webm")) return "video/webm";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".pdf")) return "application/pdf";
        return "application/octet-stream";
    }

    /** Runs a bridge call inside the page. Safe from any thread. */
    public static void sendCommand(final String js) {
        final WebView w = web;
        if (w == null) return;
        w.post(new Runnable() {
            @Override
            public void run() {
                w.evaluateJavascript("window.__pfBridge&&window.__pfBridge(" + js + ")", null);
            }
        });
    }

    private void askNotifications() {
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        /* Nothing is ever requested from here. The overlay permission is opened
           only when he taps the row in settings, and this only reads the answer:
           granted means the circle runs, not granted means the service stops and
           the row says it is off. */
        if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(this)) startBubble();
        else stopBubble();
    }

    private void stopBubble() {
        try { stopService(new Intent(this, OverlayService.class)); } catch (Exception ignored) { }
    }

    private void startBubble() {
        try {
            Intent svc = new Intent(this, OverlayService.class);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(svc);
            else startService(svc);
        } catch (Exception ignored) { }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** The page reports what it is playing so the bubble can show it. */
    /* not static: the two overlay methods need the activity to ask the system
       about this app's permission and to open its settings screen */
    public class Bridge {
        @JavascriptInterface
        public void state(String json) {
            OverlayService.onPageState(json);
        }

        @JavascriptInterface
        public void openBubble() {
            OverlayService.showBubbleFromApp();
        }

        /** Whether the circle may draw over other apps right now. */
        @JavascriptInterface
        public boolean overlayGranted() {
            return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this);
        }

        /** Opens the system screen for this app's overlay permission, and only
         *  when the person asked for it from the settings row. */
        @JavascriptInterface
        public void openOverlaySettings() {
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void toast(String text) {
            android.util.Log.i("PodForge", String.valueOf(text));
        }
    }
}
