package com.podforge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

/**
 * The floating helper. A small circle carrying the app's blue and three
 * waveform bars; tap it and three controls fan out on a half circle around it,
 * previous, play/pause and next, opening towards the middle of the screen so
 * they never fall off an edge.
 */
public class OverlayService extends Service {

    static final String PREFS = "podforge";
    static final String PREF_BUBBLE = "bubble_enabled";
    static final String EXTRA_SHOW = "show_bubble";

    /* the core is 44 and draws 44; the touch area is wider and draws nothing */
    static final float BUBBLE_DP = 44f;
    static final float TOUCH_DP = 56f;
    static final float BTN_DP = 36f;
    static final float BTN_WIN_DP = 48f;   /* button plus room for its shadow */
    static final float ARC_DP = 78f;
    static final float SPREAD = 0.96f;     /* about 55 degrees either side */
    static final float EDGE_DP = 6f;       /* nothing closer than this to an edge */

    static final int BLUE = 0xFF1457C0;
    static final int DEEP = 0xFF0F3F86;
    static final int PALE = 0xFFEEF4FF;
    static final int STROKE = 0xFFE6EDF8;
    static final int INK = 0xFF0B1B33;

    private static OverlayService live;
    private static String lastState = "";
    private static boolean bridgeAlive = false;

    private WindowManager wm;
    private View bubble;
    private Dot dot;
    private boolean playing = false;
    private int bubbleSize;
    private int touchSize;
    private WindowManager.LayoutParams bubbleLp;
    private final View[] fan = new View[3];
    private boolean fanOpen = false;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable retry = new Runnable() {
        @Override public void run() {
            if (bubble == null) addBubble();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        live = this;
        startForeground(1, buildNotification());
        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        float d = getResources().getDisplayMetrics().density;
        bubbleSize = Math.round(BUBBLE_DP * d);
        touchSize = Math.round(TOUCH_DP * d);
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
        int flags = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), flags);
        Intent show = new Intent(this, OverlayService.class);
        show.putExtra(EXTRA_SHOW, true);
        PendingIntent showPi = PendingIntent.getService(this, 1, show, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, id)
                : new Notification.Builder(this);
        b.setContentTitle("PodForge")
                .setContentText("الدايرة جاهزة")
                .setSmallIcon(R.drawable.ic_bubble)
                .setContentIntent(open)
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
        dot = new Dot(this, bubbleSize);
        bubble = dot;
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
        bubbleLp = new WindowManager.LayoutParams(
                touchSize, touchSize,
                overlayType(), flags, PixelFormat.TRANSLUCENT);
        bubbleLp.gravity = Gravity.TOP | Gravity.START;
        bubbleLp.x = Math.round(16 * getResources().getDisplayMetrics().density);
        bubbleLp.y = Math.round(240 * getResources().getDisplayMetrics().density);
        try {
            wm.addView(bubble, bubbleLp);
        } catch (Exception e) {
            /* Almost always the overlay permission. Say so instead of leaving a
               service running with nothing on screen, and try again shortly. */
            bubble = null;
            dot = null;
            toast("محتاج إذن «العرض فوق التطبيقات» عشان الدايرة تظهر");
            handler.removeCallbacks(retry);
            for (int i = 1; i <= 5; i++) handler.postDelayed(retry, 1500L * i);
            return;
        }
        dot.setClickable(true);
        dot.setPlaying(playing);
        dot.setOnTouchListener(new View.OnTouchListener() {
            private int startX, startY;
            private float downX, downY;
            private long downAt;
            private boolean moved;
            private boolean longFired;
            private final Runnable longPress = new Runnable() {
                @Override public void run() {
                    if (!moved && bubble != null) {
                        longFired = true;
                        removeBubble();
                    }
                }
            };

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
                        longFired = false;
                        handler.postDelayed(longPress, 600L);
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX;
                        float dy = e.getRawY() - downY;
                        if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
                            if (!moved) closeFan();
                            moved = true;
                            handler.removeCallbacks(longPress);
                        }
                        bubbleLp.x = startX + (int) dx;
                        bubbleLp.y = startY + (int) dy;
                        try {
                            wm.updateViewLayout(bubble, bubbleLp);
                        } catch (Exception ignored) { }
                        return true;
                    case MotionEvent.ACTION_UP:
                        handler.removeCallbacks(longPress);
                        if (!moved && !longFired && bubble != null
                                && System.currentTimeMillis() - downAt < 400) {
                            toggleFan();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        handler.removeCallbacks(longPress);
                        return true;
                }
                return false;
            }
        });
    }

    /**
     * Opens the three controls on a half circle. The direction is worked out
     * from where the circle is: it always points at the middle of the screen,
     * so the fan opens into open space instead of off the edge it sits on.
     */
    private void toggleFan() {
        if (fanOpen) {
            closeFan();
            return;
        }
        float d = getResources().getDisplayMetrics().density;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float cx = bubbleLp.x + touchSize / 2f;
        float cy = bubbleLp.y + touchSize / 2f;
        float dir = (float) Math.atan2(cy - dm.heightPixels / 2f, cx - dm.widthPixels / 2f);
        float arc = ARC_DP * d;
        float half = BTN_DP * d / 2f;
        float edge = EDGE_DP * d;

        for (int k = 0; k < 3; k++) {
            float a = dir + (k - 1) * SPREAD;
            float x = cx + (float) Math.cos(a) * arc;
            float y = cy + (float) Math.sin(a) * arc;
            x = Math.max(half + edge, Math.min(x, dm.widthPixels - half - edge));
            y = Math.max(half + edge, Math.min(y, dm.heightPixels - half - edge));

            RoundButton b = new RoundButton(this, k, playing);
            b.setClickable(true);
            final int which = k;
            b.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { fire(which); }
            });

            int win = Math.round(BTN_WIN_DP * d);
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    win, win, overlayType(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.x = Math.round(x - win / 2f);
            lp.y = Math.round(y - win / 2f);
            try {
                wm.addView(b, lp);
                fan[k] = b;
            } catch (Exception ignored) { }
        }
        fanOpen = true;
    }

    private void closeFan() {
        for (int k = 0; k < 3; k++) {
            if (fan[k] != null) {
                try { wm.removeView(fan[k]); } catch (Exception ignored) { }
                fan[k] = null;
            }
        }
        fanOpen = false;
    }

    /** A control was tapped: send it, then put the fan away. */
    private void fire(int which) {
        if (which == 0) command("prev");
        else if (which == 1) command("toggle");
        else command("next");
        closeFan();
    }

    /** Long press on the circle takes it off the screen. */
    void removeBubble() {
        closeFan();
        prefs().edit().putBoolean(PREF_BUBBLE, false).apply();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
            dot = null;
        }
        toast("اتشالت. ترجّعها من زرار «إظهار الدايرة» في الإشعار");
    }

    void command(String c) {
        if (!bridgeAlive) toast("الصفحة لسه بتفتح، جرّب بعد لحظة");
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
            if (dot != null) dot.setPlaying(playing);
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
        handler.removeCallbacks(retry);
        closeFan();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
        }
        live = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    /**
     * The circle itself. At 44 a flat disc reads as a sticker, so it carries
     * the app's own blue as a vertical gradient, a soft shadow, a hairline rim
     * along the top edge, and three white bars that breathe while playing.
     */
    static class Dot extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint rim = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint bar = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF arcBox = new RectF();
        private boolean playing = false;

        private static final float[] BASE = {0.30f, 0.58f, 0.42f};
        private static final float[] AMP = {0.13f, 0.20f, 0.15f};
        private static final float[] PHASE = {0f, 1.1f, 2.3f};

        Dot(Context c, int visualSize) {
            super(c);
            fill.setColor(BLUE);
            float margin = (TOUCH_DP - BUBBLE_DP) / 2f;
            fill.setShadowLayer(Math.min(visualSize * 0.20f, margin * 0.70f), 0f, visualSize * 0.07f,
                    Color.parseColor("#660B1B33"));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            rim.setStyle(Paint.Style.STROKE);
            rim.setColor(0x99CFE0FF);
            bar.setColor(Color.WHITE);
            setContentDescription("دايرة PodForge");
        }

        void setPlaying(boolean p) {
            if (playing == p) return;
            playing = p;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas c) {
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float r = Math.min(w, h) / 2f;
            float visual = r * BUBBLE_DP / TOUCH_DP;

            fill.setShader(new android.graphics.LinearGradient(0f, cy - visual, 0f, cy + visual,
                    Color.parseColor("#2E7BF6"), Color.parseColor("#0F3F86"),
                    android.graphics.Shader.TileMode.CLAMP));
            c.drawCircle(cx, cy, visual, fill);

            rim.setStrokeWidth(Math.max(1f, visual * 0.05f));
            arcBox.set(cx - visual + rim.getStrokeWidth() / 2f, cy - visual + rim.getStrokeWidth() / 2f,
                    cx + visual - rim.getStrokeWidth() / 2f, cy + visual - rim.getStrokeWidth() / 2f);
            c.drawArc(arcBox, 200f, 140f, false, rim);

            float t = (System.currentTimeMillis() % 100000L) / 1000f;
            float bw = visual * 0.13f;
            float gap = visual * 0.11f;
            float startX = cx - (bw * 1.5f + gap);
            bar.setAlpha(playing ? 255 : 120);
            for (int i = 0; i < 3; i++) {
                float f = BASE[i] + (playing ? AMP[i] * (float) Math.sin(t * 3.4f + PHASE[i]) : 0f);
                float bh = Math.max(visual * 0.18f, visual * f);
                float left = startX + i * (bw + gap);
                c.drawRoundRect(new RectF(left, cy - bh / 2f, left + bw, cy + bh / 2f),
                        bw / 2f, bw / 2f, bar);
            }

            if (playing) postInvalidateOnAnimation();
        }
    }

    /** One control on the arc: a white circle with a shadow and an icon. */
    static class RoundButton extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final String icon;
        private final float d;

        RoundButton(Context c, int which, boolean playing) {
            super(c);
            d = c.getResources().getDisplayMetrics().density;
            icon = which == 0 ? Icon.PREV : which == 1 ? (playing ? Icon.PAUSE : Icon.PLAY) : Icon.NEXT;
            fill.setColor(Color.WHITE);
            fill.setShadowLayer(6f * d, 0f, 3f * d, Color.parseColor("#440C285A"));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            edge.setColor(STROKE);
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(Math.max(1f, d));
        }

        @Override
        protected void onDraw(Canvas c) {
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float r = BTN_DP * d / 2f;
            c.drawCircle(cx, cy, r, fill);
            c.drawCircle(cx, cy, r - edge.getStrokeWidth() / 2f, edge);
            float s = 17f * d;
            Icon.draw(c, icon, cx - s / 2f, cy - s / 2f, s, DEEP);
        }
    }
}
