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
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

/**
 * The shell. It holds one WebView pointed at the live site, so the site stays
 * the source of truth and updates itself; only this wrapper needs reinstalling.
 * The floating bubble lives in OverlayService and talks to the page through
 * {@link #sendCommand(String)}.
 */
public class MainActivity extends AppCompatActivity {

    private static final String HOME = "https://josam999.github.io/PodForge/";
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
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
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
                   localStorage as this one. The path, not the host, is the line. */
                if (u != null && "https".equals(u.getScheme()) && "josam999.github.io".equals(u.getHost())) {
                    String path = u.getPath();
                    if (path != null && (path.equals("/PodForge") || path.startsWith("/PodForge/"))) return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) { }
                return true;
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
