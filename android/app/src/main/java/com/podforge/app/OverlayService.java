package com.podforge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;

/**
 * The floating circle. It is a small bubble over every other app; tapping it
 * opens the control ring, a big circle with small circles bursting around it.
 * Nothing here touches the page directly: every action goes through the bridge.
 */
public class OverlayService extends Service {

    static final String PREFS = "podforge";
    static final String PREF_BUBBLE = "bubble_enabled";
    static final String EXTRA_SHOW = "show_bubble";

    private static OverlayService live;
    private static String lastState = "";
    private static boolean bridgeAlive = false;

    private WindowManager wm;
    private View bubble;
    private Radial ring;
    private boolean ringShown = false;
    private boolean radioMode = false;
    private boolean playing = false;
    private int bubbleSize;
    private WindowManager.LayoutParams bubbleLp;

    @Override
    public void onCreate() {
        super.onCreate();
        live = this;
        startForeground(1, buildNotification());
        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        DisplayMetrics dm = getResources().getDisplayMetrics();
        bubbleSize = (int) (64 * dm.density);
        if (prefs().getBoolean(PREF_BUBBLE, true)) addBubble();
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private Notification buildNotification() {
        String id = "podforge_playback";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(id, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        int flags = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);

        /* The way back: if the circle was removed from the screen, this puts it
           back without needing the app open. */
        Intent show = new Intent(this, OverlayService.class);
        show.putExtra(EXTRA_SHOW, true);
        PendingIntent showPi = PendingIntent.getService(this, 1, show, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, id)
                : new Notification.Builder(this);
        b.setContentTitle("PodForge")
                .setContentText("الدايرة جاهزة")
                .setSmallIcon(R.drawable.ic_bubble)
                .setContentIntent(pi)
                .setOngoing(true);
        if (Build.VERSION.SDK_INT >= 20) {
            b.addAction(new Notification.Action.Builder(null, "إظهار الدايرة", showPi).build());
        }
        return b.build();
    }

    private int overlayType() {
        return Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
    }

    private void addBubble() {
        if (bubble != null) return;
        BubbleView b = new BubbleView(this);
        bubble = b;
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
        bubbleLp = new WindowManager.LayoutParams(
                bubbleSize, bubbleSize,
                overlayType(), flags, PixelFormat.TRANSLUCENT);
        bubbleLp.gravity = Gravity.TOP | Gravity.START;
        bubbleLp.x = 16;
        bubbleLp.y = 240;
        try {
            wm.addView(bubble, bubbleLp);
        } catch (Exception e) {
            /* Almost always the overlay permission. Say so instead of leaving a
               service running with nothing on screen, and try again shortly in
               case the permission lands while we wait. */
            bubble = null;
            toast("محتاج إذن «العرض فوق التطبيقات» عشان الدايرة تظهر");
            android.os.Handler h = new android.os.Handler(getMainLooper());
            for (int i = 1; i <= 5; i++) {
                h.postDelayed(new Runnable() {
                    @Override public void run() {
                        if (bubble == null) addBubble();
                    }
                }, 1500L * i);
            }
            return;
        }
        b.setClickable(true);
        b.setOnTouchListener(new View.OnTouchListener() {
            private int startX, startY;
            private float downX, downY;
            private long downAt;
            private boolean moved;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = bubbleLp.x;
                        startY = bubbleLp.y;
                        downX = e.getRawX();
                        downY = e.getRawY();
                        downAt = System.currentTimeMillis();
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX;
                        float dy = e.getRawY() - downY;
                        if (Math.abs(dx) > 12 || Math.abs(dy) > 12) moved = true;
                        bubbleLp.x = startX + (int) dx;
                        bubbleLp.y = startY + (int) dy;
                        try {
                            wm.updateViewLayout(bubble, bubbleLp);
                        } catch (Exception ignored) { }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!moved && System.currentTimeMillis() - downAt < 400) toggleRing();
                        return true;
                }
                return false;
            }
        });
    }

    /** Opens or closes the ring of circles around the big one. */
    private void toggleRing() {
        float d = getResources().getDisplayMetrics().density;
        if (!ringShown) {
            if (ring == null) {
                ring = new Radial(this);
                ring.sync(radioMode, playing);
            }
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                    overlayType(),
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.CENTER;
            try {
                wm.addView(ring, lp);
                ringShown = true;
                ring.sync(radioMode, playing);
                if (bubble != null) bubble.setAlpha(0.35f);
            } catch (Exception ignored) { }
        } else {
            closeRing();
        }
    }

    void closeRing() {
        if (ringShown && ring != null) {
            try { wm.removeView(ring); } catch (Exception ignored) { }
            ringShown = false;
        }
        if (bubble != null) bubble.setAlpha(1f);
    }

    /** One circle removes the circle from the screen; the notification brings it back. */
    void removeBubble() {
        closeRing();
        prefs().edit().putBoolean(PREF_BUBBLE, false).apply();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
        }
        toast("اتشالت. ترجّعها من زرار «إظهار الدايرة» في الإشعار");
    }

    void toggleMode() {
        radioMode = !radioMode;
        command(radioMode ? "radio" : "episodes");
        if (ring != null) ring.sync(radioMode, playing);
    }

    void command(String c) {
        if (!bridgeAlive) {
            toast("الصفحة لسه بتفتح، جرّب بعد لحظة");
        }
        if (c.startsWith("sleep:")) {
            MainActivity.sendCommand("\"sleep\"," + c.substring(6));
            return;
        }
        MainActivity.sendCommand("\"" + c + "\"");
    }

    private void applyState() {
        if (lastState.isEmpty()) return;
        try {
            org.json.JSONObject o = new org.json.JSONObject(lastState);
            playing = o.optBoolean("playing", playing);
            radioMode = "station".equals(o.optString("kind", ""));
            if (ring != null) ring.sync(radioMode, playing);
        } catch (Exception ignored) { }
    }

    public static void onPageState(String json) {
        bridgeAlive = true;
        lastState = json == null ? "" : json;
        OverlayService s = live;
        if (s != null) s.applyState();
    }

    public static void setBridgeAlive(boolean alive) {
        bridgeAlive = alive;
    }

    public static void showBubbleFromApp() {
        OverlayService s = live;
        if (s != null) s.addBubble();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean show = intent != null && intent.getBooleanExtra(EXTRA_SHOW, false);
        if (show) prefs().edit().putBoolean(PREF_BUBBLE, true).apply();
        /* Every start is a chance to put the bubble back, which is how the app
           recovers after the permission is granted. */
        if (show || prefs().getBoolean(PREF_BUBBLE, true)) addBubble();
        return START_STICKY;
    }

    private void toast(String text) {
        try {
            android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show();
        } catch (Exception ignored) { }
    }

    @Override
    public void onDestroy() {
        if (ringShown && ring != null) {
            try { wm.removeView(ring); } catch (Exception ignored) { }
        }
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
        }
        live = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    /** The circle itself: our blue, the disc, and the two engraved arcs. */
    static class BubbleView extends View {
        private final android.graphics.Paint fill = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final android.graphics.Paint arc = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final android.graphics.Paint hole = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);

        BubbleView(Context c) {
            super(c);
            fill.setColor(Color.parseColor("#1457C0"));
            fill.setShadowLayer(8f, 0f, 3f, Color.parseColor("#33000000"));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            arc.setStyle(android.graphics.Paint.Style.STROKE);
            arc.setColor(Color.parseColor("#8FB4F5"));
            hole.setColor(Color.parseColor("#0F3F86"));
        }

        @Override
        protected void onDraw(android.graphics.Canvas c) {
            float w = getWidth();
            float cx = w / 2f;
            float cy = getHeight() / 2f;
            float r = w / 2f - 4;
            c.drawCircle(cx, cy, r, fill);
            arc.setStrokeWidth(r * 0.09f);
            android.graphics.RectF box = new android.graphics.RectF(cx - r * 0.62f, cy - r * 0.62f, cx + r * 0.62f, cy + r * 0.62f);
            c.drawArc(box, -60, 120, false, arc);
            c.drawArc(box, 120, 120, false, arc);
            c.drawCircle(cx, cy, r * 0.16f, hole);
        }
    }
}
