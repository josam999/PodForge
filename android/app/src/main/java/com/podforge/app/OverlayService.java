package com.podforge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.BroadcastReceiver;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.media.AudioManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

/**
 * The floating helper. A small circle carrying the app's blue and three
 * waveform bars. Tap it and five controls fan out on an arc around it, opening
 * towards the middle of the screen so they never fall off an edge: play/pause,
 * previous, next, the phone's own volume panel, and a sleep timer whose four
 * lengths take the fan's place. Dragging the circle brings a delete target up
 * at the bottom of the screen; drop the circle on it and the helper is gone.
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
    /* six buttons on one arc. The first pair is the arc he approved for five,
       widened just enough to keep 16dp of air; a fan that would be pushed off
       an edge moves to the next pair instead, which is wider and tighter. */
    static final float[] FAN_RADIUS_DP = {125f, 150f, 166f};
    static final float[] FAN_SPREAD_DEG = {120f, 100f, 90f};
    static final float EDGE_DP = 6f;       /* nothing closer than this to an edge */
    static final float DRAG_DP = 8f;       /* movement before a tap becomes a drag */

    static final float PILL_W_DP = 52f;
    static final float PILL_H_DP = 30f;
    static final float PILL_GAP_DP = 8f;
    static final float PILL_WIN_W_DP = 60f;
    static final float PILL_WIN_H_DP = 38f;
    static final float PILL_INSET_DP = 4f;

    /* one turn an hour is 0.1 degrees a second: a one-second tick moves the
       edge by a hundredth of a pixel, so it reads as continuous without an
       animation loop */
    static final long TURN_MS = 3600000L;
    static final float RIPPLE_DP = 100f;      /* the ripple window, wider than the ring it draws */
    static final float RIPPLE_MS = 260f;

    static final float TARGET_DP = 64f;       /* the target once it is armed */
    static final float TARGET_IDLE_DP = 40f;
    static final float TARGET_LIFT_DP = 64f;  /* its centre above the bottom edge */
    static final float TARGET_HIT_DP = 40f;   /* armed within this of the centre */
    static final float TARGET_WIN_DP = 84f;

    static final int BLUE = 0xFF1457C0;
    static final int DEEP = 0xFF0F3F86;
    static final int PALE = 0xFFEEF4FF;
    static final int STROKE = 0xFFE6EDF8;
    static final int INK = 0xFF0B1B33;

    /* Tapjacking guard. While this is on, a touch that arrives while another
       app's window is lying over the circle is ignored instead of obeyed. It
       is off until a phone confirms it: some ROMs mark ordinary system windows
       as obscured, and the cost of a false positive is one tap doing nothing. */
    static final boolean FILTER_OBSCURED = false;

    static final int[] SLEEP_MINUTES = {15, 30, 45, 60};
    static final String[] SLEEP_LABELS = {"١٥ د", "٣٠ د", "٤٥ د", "٦٠ د"};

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
    private final View[] fan = new View[6];
    private final float[][] fanPts = new float[6][2];
    private boolean fanOpen = false;
    private boolean radioMode = false;
    private final View[] pills = new View[4];
    private boolean sleepOpen = false;
    private View ripple;
    private Ripple rippleView;
    private WindowManager.LayoutParams rippleLp;
    private View target;
    private TargetView targetView;
    private boolean targetShown = false;
    private boolean armed = false;
    private float density;

    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    /* While the screen is off there is nothing to animate, so the tick is not
       merely skipped, it is removed: no callback runs at all until the screen
       comes back. The angle comes from elapsed real time, so the disc is in the
       right place the moment the tick restarts. */
    private final BroadcastReceiver screenReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            String a = i == null ? null : i.getAction();
            if (Intent.ACTION_SCREEN_OFF.equals(a)) {
                handler.removeCallbacks(tick);
            } else if (Intent.ACTION_SCREEN_ON.equals(a)) {
                startTick();
            }
        }
    };

    /* When the route goes away - headphones pulled, the Bluetooth set switched
       off or walked out of range - the system says so here. The page plays the
       audio, so the answer is to tell the page to stop rather than let the sound
       fall out of the phone's speaker in a room the person did not choose. */
    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            if (i == null || !AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction())) return;
            if (!playingAccordingToPage()) return;
            MainActivity.sendCommand("\"routepause\"");
        }
    };

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (dot != null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm == null || pm.isInteractive()) dot.invalidate();
            }
            handler.postDelayed(this, 1000L);
        }
    };
    private final Runnable retry = new Runnable() {
        @Override public void run() {
            if (bubble == null) addBubble();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        /* the permission can be taken away while this runs: no permission, no
           service, and nothing left drawing or holding a notification */
        if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) {
            stopSelf();
            return;
        }
        live = this;
        startForeground(1, buildNotification());
        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        density = getResources().getDisplayMetrics().density;
        bubbleSize = Math.round(BUBBLE_DP * density);
        touchSize = Math.round(TOUCH_DP * density);
        IntentFilter screen = new IntentFilter();
        screen.addAction(Intent.ACTION_SCREEN_ON);
        screen.addAction(Intent.ACTION_SCREEN_OFF);
        try {
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenReceiver, screen, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(screenReceiver, screen);
        } catch (Exception ignored) { }
        IntentFilter noisy = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        try {
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisyReceiver, noisy, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(noisyReceiver, noisy);
        } catch (Exception ignored) { }

        if (prefs().getBoolean(PREF_BUBBLE, true)) addBubble();
    }

    private void startTick() {
        handler.removeCallbacks(tick);
        if (dot != null) handler.postDelayed(tick, 1000L);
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
        bubbleLp.x = Math.round(16 * density);
        bubbleLp.y = Math.round(240 * density);

        /* the ripple goes in first: overlay windows stack in the order they are
           added, so this keeps it under the circle and under the fan, and being
           not touchable it can never eat a tap */
        if (ripple != null) {
            try { wm.removeView(ripple); } catch (Exception ignored) { }
            ripple = null;
            rippleView = null;
        }
        int rip = Math.round(RIPPLE_DP * density);
        rippleView = new Ripple(this);
        rippleLp = new WindowManager.LayoutParams(
                rip, rip, overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT);
        rippleLp.gravity = Gravity.TOP | Gravity.START;
        placeRipple();
        try {
            wm.addView(rippleView, rippleLp);
            ripple = rippleView;
        } catch (Exception ignored) {
            rippleView = null;
        }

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
        dot.setFilterTouchesWhenObscured(FILTER_OBSCURED);
        dot.setPlaying(playing);
        startTick();
        dot.setOnTouchListener(new View.OnTouchListener() {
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
                    case MotionEvent.ACTION_MOVE: {
                        float dx = e.getRawX() - downX;
                        float dy = e.getRawY() - downY;
                        float slop = DRAG_DP * density;
                        if (!moved && (Math.abs(dx) > slop || Math.abs(dy) > slop)) {
                            /* a drag is not a tap: the fan goes away and the
                               delete target comes up */
                            closeFan();
                            closeSleep();
                            showTarget();
                            moved = true;
                        }
                        if (!moved) return true;
                        DisplayMetrics dm = getResources().getDisplayMetrics();
                        int x = startX + (int) dx;
                        int y = startY + (int) dy;
                        x = Math.max(0, Math.min(x, dm.widthPixels - touchSize));
                        y = Math.max(0, Math.min(y, dm.heightPixels - touchSize));
                        bubbleLp.x = x;
                        bubbleLp.y = y;
                        try {
                            wm.updateViewLayout(bubble, bubbleLp);
                        } catch (Exception ignored) { }
                        moveRipple();
                        updateArmed();
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        if (moved) {
                            boolean drop = armed;
                            hideTarget();
                            if (drop) removeBubble();
                        } else if (System.currentTimeMillis() - downAt < 400 && bubble != null) {
                            if (rippleView != null) rippleView.burst();
                            toggleFan();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        hideTarget();
                        return true;
                }
                return false;
            }
        });
    }

    /* ---------------------------------------------------------------- the fan */

    /**
     * Where the fan should open. The nearest edge gives the direction, and when
     * two edges are comparably close the fan opens along the diagonal between
     * them, so five controls fit on screen from a corner too.
     */
    private float fanDirection() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float cx = bubbleLp.x + touchSize / 2f;
        float cy = bubbleLp.y + touchSize / 2f;
        float dl = cx;
        float dr = dm.widthPixels - cx;
        float dt = cy;
        float db = dm.heightPixels - cy;
        float[][] edges = {{dl, 0f}, {dr, (float) Math.PI}, {dt, (float) (Math.PI / 2)}, {db, (float) (-Math.PI / 2)}};
        for (int i = 0; i < edges.length; i++) {
            for (int j = i + 1; j < edges.length; j++) {
                if (edges[j][0] < edges[i][0]) {
                    float[] t = edges[i];
                    edges[i] = edges[j];
                    edges[j] = t;
                }
            }
        }
        if (edges[1][0] <= edges[0][0] * 1.6f) {
            float x = (float) (Math.cos(edges[0][1]) + Math.cos(edges[1][1]));
            float y = (float) (Math.sin(edges[0][1]) + Math.sin(edges[1][1]));
            return (float) Math.atan2(y, x);
        }
        return edges[0][1];
    }

    private void toggleFan() {
        if (fanOpen) {
            closeFan();
            return;
        }
        if (sleepOpen) closeSleep();
        openFan();
    }

    private void openFan() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float cx = bubbleLp.x + touchSize / 2f;
        float cy = bubbleLp.y + touchSize / 2f;
        float dir = fanDirection();
        float half = BTN_DP * density / 2f;
        float edge = EDGE_DP * density;

        /* the first arc whose six buttons all land on screen without more than
           the 6dp clamp moving them */
        for (int i = 0; i < FAN_RADIUS_DP.length; i++) {
            float worst = placeFan(cx, cy, dir, FAN_RADIUS_DP[i] * density,
                    FAN_SPREAD_DEG[i], dm.widthPixels, dm.heightPixels, half, edge);
            if (worst <= 6f * density) break;
        }

        for (int k = 0; k < 6; k++) {
            String icon;
            if (k == 0) icon = playing ? Icon.PAUSE : Icon.PLAY;
            else if (k == 1) icon = Icon.PREV;
            else if (k == 2) icon = Icon.NEXT;
            else if (k == 3) icon = Icon.SPEAKER;
            else if (k == 4) icon = Icon.MOON;
            else icon = radioMode ? Icon.RADIO : Icon.BARS;

            RoundButton b = new RoundButton(this, icon);
            b.setClickable(true);
            b.setFilterTouchesWhenObscured(FILTER_OBSCURED);
            final int which = k;
            b.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { fire(which); }
            });

            int win = Math.round(BTN_WIN_DP * density);
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    win, win, overlayType(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.x = Math.round(fanPts[k][0] - win / 2f);
            lp.y = Math.round(fanPts[k][1] - win / 2f);
            try {
                wm.addView(b, lp);
                fan[k] = b;
            } catch (Exception ignored) { }
        }
        fanOpen = true;
    }

    /** Fills fanPts for one radius and spread, and reports the worst clamp used. */
    private float placeFan(float cx, float cy, float dir, float radius, float spreadDeg,
                           int width, int height, float half, float edge) {
        float step = (float) Math.toRadians(spreadDeg / 5f);
        float worst = 0f;
        for (int k = 0; k < 6; k++) {
            float a = dir + (k - 2.5f) * step;
            float x = cx + (float) Math.cos(a) * radius;
            float y = cy + (float) Math.sin(a) * radius;
            float px = Math.max(half + edge, Math.min(x, width - half - edge));
            float py = Math.max(half + edge, Math.min(y, height - half - edge));
            float moved = (float) Math.hypot(px - x, py - y);
            if (moved > worst) worst = moved;
            fanPts[k][0] = px;
            fanPts[k][1] = py;
        }
        return worst;
    }

    private void closeFan() {
        for (int k = 0; k < 6; k++) {
            if (fan[k] != null) {
                try { wm.removeView(fan[k]); } catch (Exception ignored) { }
                fan[k] = null;
            }
        }
        fanOpen = false;
    }

    /* -------------------------------------------------------- the sleep timer */

    private void openSleep() {
        if (sleepOpen) return;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float cx = bubbleLp.x + touchSize / 2f;
        float cy = bubbleLp.y + touchSize / 2f;
        float pw = PILL_W_DP * density;
        float ph = PILL_H_DP * density;
        float gap = PILL_GAP_DP * density;
        float total = 4 * ph + 3 * gap;
        float edge = EDGE_DP * density;
        float inset = PILL_INSET_DP * density;

        /* the options take the fan's place, stacked on the open side of the
           circle so they never land on top of it */
        float left = cx < dm.widthPixels / 2f
                ? cx + 34f * density
                : cx - 34f * density - pw;
        left = Math.max(edge, Math.min(left, dm.widthPixels - pw - edge));
        float top = Math.max(edge, Math.min(cy - total / 2f, dm.heightPixels - total - edge));

        for (int j = 0; j < 4; j++) {
            Pill p = new Pill(this, SLEEP_LABELS[j]);
            p.setClickable(true);
            p.setFilterTouchesWhenObscured(FILTER_OBSCURED);
            final int minutes = SLEEP_MINUTES[j];
            p.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) {
                    command("sleep:" + minutes);
                    closeSleep();
                }
            });
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    Math.round(PILL_WIN_W_DP * density), Math.round(PILL_WIN_H_DP * density),
                    overlayType(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.x = Math.round(left - inset);
            lp.y = Math.round(top + j * (ph + gap) - inset);
            try {
                wm.addView(p, lp);
                pills[j] = p;
            } catch (Exception ignored) { }
        }
        sleepOpen = true;
    }

    private void closeSleep() {
        for (int j = 0; j < 4; j++) {
            if (pills[j] != null) {
                try { wm.removeView(pills[j]); } catch (Exception ignored) { }
                pills[j] = null;
            }
        }
        sleepOpen = false;
    }

    /* ------------------------------------------------------ the delete target */

    private void showTarget() {
        if (targetShown) return;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int win = Math.round(TARGET_WIN_DP * density);
        targetView = new TargetView(this);
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                win, win, overlayType(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = (dm.widthPixels - win) / 2;
        lp.y = Math.round(dm.heightPixels - TARGET_LIFT_DP * density - win / 2f);
        try {
            wm.addView(targetView, lp);
            target = targetView;
            targetShown = true;
            armed = false;
        } catch (Exception ignored) { }
    }

    private void updateArmed() {
        if (!targetShown) return;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float tcx = dm.widthPixels / 2f;
        float tcy = dm.heightPixels - TARGET_LIFT_DP * density;
        float bcx = bubbleLp.x + touchSize / 2f;
        float bcy = bubbleLp.y + touchSize / 2f;
        float dx = bcx - tcx;
        float dy = bcy - tcy;
        boolean now = Math.sqrt(dx * dx + dy * dy) <= TARGET_HIT_DP * density;
        if (now == armed) return;
        armed = now;
        if (targetView != null) targetView.setArmed(armed);
        if (dot != null) dot.setArmed(armed);
    }

    private void placeRipple() {
        if (rippleLp == null || bubbleLp == null) return;
        int rip = Math.round(RIPPLE_DP * density);
        rippleLp.x = bubbleLp.x + touchSize / 2 - rip / 2;
        rippleLp.y = bubbleLp.y + touchSize / 2 - rip / 2;
    }

    private void moveRipple() {
        if (ripple == null) return;
        placeRipple();
        try { wm.updateViewLayout(ripple, rippleLp); } catch (Exception ignored) { }
    }

    private void hideTarget() {
        if (target != null) {
            try { wm.removeView(target); } catch (Exception ignored) { }
        }
        target = null;
        targetView = null;
        targetShown = false;
        armed = false;
        if (dot != null) dot.setArmed(false);
    }

    /* ------------------------------------------------------------- the taps */

    /** A control was tapped: send it, then put the fan away. */
    private void fire(int which) {
        if (which == 3) {
            raiseVolume();
            closeFan();
            return;
        }
        if (which == 4) {
            closeFan();
            openSleep();
            return;
        }
        if (which == 5) {
            /* the mode switch: flip, swap its own icon, tell the page */
            radioMode = !radioMode;
            if (fan[5] instanceof RoundButton) ((RoundButton) fan[5]).setIcon(radioMode ? Icon.RADIO : Icon.BARS);
            /* a mode switch, not a plain navigation: the page decides whether
               something is already playing before it starts anything */
            command(radioMode ? "mode:radio" : "mode:podcast");
            return;
        }
        if (which == 1) command("prev");
        else if (which == 2) command("next");
        else command("toggle");
        closeFan();
    }

    /**
     * The phone's own volume panel. An overlay window cannot open that dialog
     * itself, but asking the audio service for one step up with FLAG_SHOW_UI
     * makes the system draw it, over whatever is on screen. No permission.
     */
    private void raiseVolume() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE,
                        AudioManager.FLAG_SHOW_UI);
            }
        } catch (Exception e) {
            toast("مش قادر أفتح الصوت من هنا");
        }
    }

    /** Drop on the target takes the circle off the screen. */
    void removeBubble() {
        closeFan();
        closeSleep();
        hideTarget();
        prefs().edit().putBoolean(PREF_BUBBLE, false).apply();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
            dot = null;
        }
        if (ripple != null) {
            try { wm.removeView(ripple); } catch (Exception ignored) { }
            ripple = null;
            rippleView = null;
        }
        toast("اتشالت. ترجّعها من زرار «إظهار الدايرة» في الإشعار");
    }

    void command(String c) {
        if (!bridgeAlive) toast("الصفحة لسه بتفتح، جرّب بعد لحظة");
        if (c.startsWith("sleep:")) {
            MainActivity.sendCommand("\"sleep\"," + c.substring(6));
            return;
        }
        if (c.startsWith("mode:")) {
            MainActivity.sendCommand("\"mode\",\"" + c.substring(5) + "\"");
            return;
        }
        MainActivity.sendCommand("\"" + c + "\"");
    }

    private void applyState() {
        if (lastState.isEmpty()) return;
        try {
            org.json.JSONObject o = new org.json.JSONObject(lastState);
            playing = o.optBoolean("playing", playing);
            boolean wasRadio = radioMode;
            radioMode = "radio".equals(o.optString("view", radioMode ? "radio" : ""));
            if (dot != null) dot.setPlaying(playing);
            if (wasRadio != radioMode && fanOpen && fan[5] instanceof RoundButton) {
                ((RoundButton) fan[5]).setIcon(radioMode ? Icon.RADIO : Icon.BARS);
            }
        } catch (Exception ignored) { }
    }

    /** The page reports what it is doing; this is the last word it gave us. */
    private boolean playingAccordingToPage() {
        String js = lastState;
        if (js == null || js.length() == 0) return false;
        try {
            return new org.json.JSONObject(js).optBoolean("playing", false);
        } catch (Exception e) {
            return false;
        }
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
        /* not sticky: if the system takes this service away, it stays away
           until the app asks for it again */
        return START_NOT_STICKY;
    }

    private void toast(String text) {
        try {
            android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show();
        } catch (Exception ignored) { }
    }

    /** Everything this service put on the screen, taken off again. */
    private void teardown() {
        handler.removeCallbacks(tick);
        closeFan();
        closeSleep();
        hideTarget();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
            dot = null;
        }
        if (ripple != null) {
            try { wm.removeView(ripple); } catch (Exception ignored) { }
            ripple = null;
            rippleView = null;
        }
    }

    @Override
    public void onDestroy() {
        try { unregisterReceiver(screenReceiver); } catch (Exception ignored) { }
        try { unregisterReceiver(noisyReceiver); } catch (Exception ignored) { }
        handler.removeCallbacks(retry);
        teardown();
        live = null;
        super.onDestroy();
    }

    /**
     * The app was swiped out of recents. Nothing of it outlives that: the
     * circle, the fan, the sleep options and the delete target come off the
     * screen, the notification goes with them, and the service stops itself.
     * onStartCommand returns START_NOT_STICKY, so the system does not bring it
     * back on its own afterwards; the bubble returns the next time the app is
     * opened, because that is a start the user asked for.
     */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        handler.removeCallbacks(retry);
        teardown();
        try {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
        } catch (Exception ignored) { }
        stopSelf();
        live = null;
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    /**
     * The circle itself. At 44 a flat disc reads as a sticker, so it carries
     * the app's own blue as a vertical gradient, a soft shadow, a hairline rim
     * along the top edge, and three white bars that breathe while playing.
     * Over the delete target it shrinks and picks up a white ring, so the drop
     * is visible before the finger lifts.
     */
    static class Dot extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint shade = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint rim = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint bar = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF arcBox = new RectF();
        private boolean playing = false;
        private boolean armed = false;

        private static final float[] BASE = {0.30f, 0.58f, 0.42f};
        private static final float[] AMP = {0.13f, 0.20f, 0.15f};
        private static final float[] PHASE = {0f, 1.1f, 2.3f};

        Dot(Context c, int visualSize) {
            super(c);
            fill.setColor(BLUE);
            /* the shadow belongs to the light in the room, not to the disc, so a
               separate pass draws it and that pass does not turn */
            shade.setColor(BLUE);
            float margin = (TOUCH_DP - BUBBLE_DP) / 2f;
            shade.setShadowLayer(Math.min(visualSize * 0.20f, margin * 0.70f), 0f, visualSize * 0.07f,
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

        void setArmed(boolean a) {
            if (armed == a) return;
            armed = a;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas c) {
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float r = Math.min(w, h) / 2f;
            float visual = armed ? r * (20f / TOUCH_DP) : r * BUBBLE_DP / TOUCH_DP;

            /* the shadow lies flat on the screen and does not turn with the disc */
            shade.setShader(null);
            shade.setAlpha(255);
            c.drawCircle(cx, cy, visual, shade);

            /* One turn an hour, read from the clock rather than counted, so it
               cannot drift and there is no seam where it wraps. Only the disc
               turns: the gradient and the rim highlight travel round the edge,
               and the bars below stay upright. */
            float deg = (SystemClock.elapsedRealtime() % TURN_MS) * 360f / TURN_MS;
            int turn = c.save();
            c.rotate(deg, cx, cy);

            fill.setShader(new android.graphics.LinearGradient(0f, cy - visual, 0f, cy + visual,
                    Color.parseColor("#2E7BF6"), Color.parseColor("#0F3F86"),
                    android.graphics.Shader.TileMode.CLAMP));
            c.drawCircle(cx, cy, visual, fill);

            if (armed) {
                rim.setColor(Color.WHITE);
                rim.setStrokeWidth(r * (2.5f / TOUCH_DP));
            } else {
                rim.setColor(0x99CFE0FF);
                rim.setStrokeWidth(Math.max(1f, visual * 0.05f));
            }
            float sw = rim.getStrokeWidth();
            arcBox.set(cx - visual + sw / 2f, cy - visual + sw / 2f,
                    cx + visual - sw / 2f, cy + visual - sw / 2f);
            if (armed) {
                c.drawCircle(cx, cy, visual - sw / 2f, rim);
            } else {
                c.drawArc(arcBox, 200f, 140f, false, rim);
            }
            c.restoreToCount(turn);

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

            /* the bars breathe on a 1.9s sine: twenty frames a second carries it
               with no visible step and is a third of the work of a 60fps loop
               that this always-on overlay would otherwise run the whole time
               something is playing */
            if (playing) postInvalidateDelayed(50L);
        }
    }

    /**
     * Two rings out of the circle on a tap. It lives in its own window under
     * the circle, draws nothing at all while idle, and cannot take a touch.
     */
    static class Ripple extends View {
        private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        private long startAt = -1L;
        private final float d;

        Ripple(Context c) {
            super(c);
            d = c.getResources().getDisplayMetrics().density;
            ring.setStyle(Paint.Style.STROKE);
            ring.setColor(0xFF2E7BF6);
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        }

        void burst() {
            startAt = SystemClock.uptimeMillis();
            invalidate();
        }

        @Override
        protected void onDraw(Canvas c) {
            if (startAt < 0L) return;
            float t = (SystemClock.uptimeMillis() - startAt) / RIPPLE_MS;
            if (t >= 1f) {
                startAt = -1L;
                return;
            }
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            for (int i = 0; i < 2; i++) {
                float tt = t - i * 0.14f;
                if (tt <= 0f) continue;
                if (tt > 1f) tt = 1f;
                float radius = (BUBBLE_DP / 2f + 26f * tt) * d;
                ring.setAlpha((int) (110f * (1f - tt)));
                ring.setStrokeWidth((2.4f - 1.2f * tt) * d);
                c.drawCircle(cx, cy, radius, ring);
            }
            postInvalidateOnAnimation();
        }
    }

    /** One control on the arc: a white circle with a shadow and an icon. */
    static class RoundButton extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private String icon;
        private final float d;

        RoundButton(Context c, String icon) {
            super(c);
            d = c.getResources().getDisplayMetrics().density;
            this.icon = icon;
            fill.setColor(Color.WHITE);
            fill.setShadowLayer(6f * d, 0f, 3f * d, Color.parseColor("#440C285A"));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            edge.setColor(STROKE);
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(Math.max(1f, d));
        }

        void setIcon(String name) {
            if (icon.equals(name)) return;
            icon = name;
            invalidate();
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

    /** One sleep length: a white pill with the minutes in it. */
    static class Pill extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF box = new RectF();
        private final String label;
        private final float d;

        Pill(Context c, String label) {
            super(c);
            d = c.getResources().getDisplayMetrics().density;
            this.label = label;
            fill.setColor(Color.WHITE);
            fill.setShadowLayer(5f * d, 0f, 3f * d, Color.parseColor("#380C285A"));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            edge.setColor(STROKE);
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(Math.max(1f, d));
            text.setColor(INK);
            text.setTextSize(12f * d);
            text.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            text.setTextAlign(Paint.Align.CENTER);
        }

        @Override
        protected void onDraw(Canvas c) {
            float inset = PILL_INSET_DP * d;
            box.set(inset, inset, getWidth() - inset, getHeight() - inset);
            float radius = box.height() / 2f;
            c.drawRoundRect(box, radius, radius, fill);
            RectF strokeBox = new RectF(box);
            strokeBox.inset(edge.getStrokeWidth() / 2f, edge.getStrokeWidth() / 2f);
            c.drawRoundRect(strokeBox, radius, radius, edge);
            float baseline = box.centerY() - (text.descent() + text.ascent()) / 2f;
            c.drawText(label, box.centerX(), baseline, text);
        }
    }

    /** The target that appears while the circle is being dragged. */
    static class TargetView extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint cross = new Paint(Paint.ANTI_ALIAS_FLAG);
        private boolean armed = false;
        private final float d;

        TargetView(Context c) {
            super(c);
            d = c.getResources().getDisplayMetrics().density;
            fill.setColor(Color.WHITE);
            fill.setShadowLayer(7f * d, 0f, 4f * d, Color.parseColor("#330C285A"));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            edge.setColor(STROKE);
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(Math.max(1f, d));
            cross.setStyle(Paint.Style.STROKE);
            cross.setStrokeCap(Paint.Cap.ROUND);
        }

        void setArmed(boolean a) {
            if (armed == a) return;
            armed = a;
            invalidate();
        }

        private void drawCross(Canvas c, float cx, float cy, float size) {
            float h = size / 2f;
            float inset = size * 0.22f;
            c.drawLine(cx - h + inset, cy - h + inset, cx + h - inset, cy + h - inset, cross);
            c.drawLine(cx + h - inset, cy - h + inset, cx - h + inset, cy + h - inset, cross);
        }

        @Override
        protected void onDraw(Canvas c) {
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float radius = (armed ? TARGET_DP : TARGET_IDLE_DP) * d / 2f;
            fill.setColor(armed ? BLUE : Color.WHITE);
            c.drawCircle(cx, cy, radius, fill);
            if (!armed) c.drawCircle(cx, cy, radius - edge.getStrokeWidth() / 2f, edge);
            float size = (armed ? 40f : 18f) * d;
            cross.setColor(armed ? Color.WHITE : DEEP);
            cross.setAlpha(armed ? 255 : 191);
            cross.setStrokeWidth(size * 0.10f);
            drawCross(c, cx, cy, size);
        }
    }
}
