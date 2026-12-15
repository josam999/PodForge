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
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The floating helper. A small circle the same size as the app's search icon,
 * and when it is tapped a small box with the name of what is playing and one
 * button that removes the circle from the screen.
 */
public class OverlayService extends Service {

    static final String PREFS = "podforge";
    static final String PREF_BUBBLE = "bubble_enabled";
    static final String EXTRA_SHOW = "show_bubble";

    /* The visible circle is the size of .searchbar .si in the app: 19px. The
       touch area is larger so a thumb can find it; nothing visible changes. */
    static final float BUBBLE_DP = 12f;
    static final float TOUCH_DP = 36f;

    static final int BLUE = 0xFF1457C0;
    static final int DEEP = 0xFF0F3F86;
    static final int PALE = 0xFFEEF4FF;
    static final int STROKE = 0xFFDDE6F4;
    static final int INK = 0xFF0B1B33;
    static final int LABEL = 0xFF7B8AA5;

    private static OverlayService live;
    private static String lastState = "";
    private static boolean bridgeAlive = false;

    private WindowManager wm;
    private View bubble;
    private View panel;
    private TextView panelTitle;
    private boolean panelShown = false;
    private int bubbleSize;
    private int touchSize;
    private WindowManager.LayoutParams bubbleLp;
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
        Dot dot = new Dot(this, bubbleSize);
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
            toast("محتاج إذن «العرض فوق التطبيقات» عشان الدايرة تظهر");
            handler.removeCallbacks(retry);
            for (int i = 1; i <= 5; i++) handler.postDelayed(retry, 1500L * i);
            return;
        }
        dot.setClickable(true);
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
                        if (!moved && System.currentTimeMillis() - downAt < 400) togglePanel();
                        return true;
                }
                return false;
            }
        });
    }

    /** The small box: what is playing, and the one button that removes the circle. */
    private void buildPanel() {
        float d = getResources().getDisplayMetrics().density;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(Math.round(10 * d), Math.round(6 * d), Math.round(7 * d), Math.round(6 * d));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(13 * d);
        bg.setColor(Color.WHITE);
        bg.setStroke(Math.max(1, Math.round(d)), STROKE);
        box.setBackground(bg);
        box.setElevation(10 * d);

        panelTitle = new TextView(this);
        panelTitle.setText("PodForge");
        panelTitle.setTextColor(INK);
        panelTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        panelTitle.setSingleLine(true);
        panelTitle.setEllipsize(android.text.TextUtils.TruncateAt.END);
        panelTitle.setMaxWidth(Math.round(178 * d));
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tlp.setMarginEnd(Math.round(8 * d));
        box.addView(panelTitle, tlp);

        FrameLayout close = new FrameLayout(this);
        GradientDrawable cbg = new GradientDrawable();
        cbg.setShape(GradientDrawable.OVAL);
        cbg.setColor(PALE);
        cbg.setStroke(Math.max(1, Math.round(d)), STROKE);
        close.setBackground(cbg);
        Icon x = new Icon(this, Icon.X, DEEP);
        FrameLayout.LayoutParams xlp = new FrameLayout.LayoutParams(Math.round(12 * d), Math.round(12 * d));
        xlp.gravity = Gravity.CENTER;
        close.addView(x, xlp);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(Math.round(24 * d), Math.round(24 * d));
        close.setClickable(true);
        close.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { removeBubble(); }
        });
        box.addView(close, clp);

        panel = box;
    }

    private void togglePanel() {
        if (panelShown) {
            hidePanel();
            return;
        }
        if (panel == null) buildPanel();
        applyState();

        float d = getResources().getDisplayMetrics().density;
        panel.measure(View.MeasureSpec.makeMeasureSpec(Math.round(236 * d), View.MeasureSpec.AT_MOST),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int pw = panel.getMeasuredWidth();
        int ph = panel.getMeasuredHeight();
        DisplayMetrics dm = getResources().getDisplayMetrics();

        int x = bubbleLp.x + touchSize / 2 - pw / 2;
        x = Math.max(Math.round(8 * d), Math.min(x, dm.widthPixels - pw - Math.round(8 * d)));
        int y = bubbleLp.y + touchSize + Math.round(8 * d);
        if (y + ph > dm.heightPixels - Math.round(8 * d)) y = bubbleLp.y - ph - Math.round(8 * d);
        if (y < Math.round(8 * d)) y = Math.round(8 * d);

        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                pw, ph, overlayType(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = x;
        lp.y = y;
        try {
            wm.addView(panel, lp);
            panelShown = true;
        } catch (Exception ignored) { }
    }

    private void hidePanel() {
        if (panelShown && panel != null) {
            try { wm.removeView(panel); } catch (Exception ignored) { }
            panelShown = false;
        }
    }

    /** The one button in the box: the circle leaves the screen. */
    void removeBubble() {
        hidePanel();
        prefs().edit().putBoolean(PREF_BUBBLE, false).apply();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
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
        if (panelTitle == null || lastState.isEmpty()) return;
        try {
            org.json.JSONObject o = new org.json.JSONObject(lastState);
            String title = o.optString("title", "");
            if (title.isEmpty()) title = o.optString("sub", "");
            panelTitle.setText(title.isEmpty() ? "PodForge" : title);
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
        hidePanel();
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
            bubble = null;
        }
        live = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    /** The circle itself: a plain disc, because at 19dp nothing else reads. */
    static class Dot extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);

        Dot(Context c, int visualSize) {
            super(c);
            fill.setColor(BLUE);
            fill.setShadowLayer(4f, 0f, 2f, Color.parseColor("#550B1B33"));
            edge.setColor(0xFF8FB4F5);
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(Math.max(1f, visualSize * 0.09f));
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            setContentDescription("دايرة PodForge");
        }

        @Override
        protected void onDraw(Canvas c) {
            float r = Math.min(getWidth(), getHeight()) / 2f;
            /* the drawn disc is the visual size; the rest is touch area */
            float visual = r * BUBBLE_DP / TOUCH_DP;
            c.drawCircle(r, r, visual, fill);
            c.drawCircle(r, r, visual - edge.getStrokeWidth() / 2f, edge);
        }
    }
}
