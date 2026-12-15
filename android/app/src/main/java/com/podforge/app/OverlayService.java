package com.podforge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.os.Build;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

/**
 * The floating circle. It is a tiny bubble over every other app; tapping it
 * opens a panel with volume, the sleep timer, play/pause, stepping through
 * episodes, and a switch to radio with the dial for stepping stations. The
 * panel does not touch the page directly: every action goes through the bridge.
 */
public class OverlayService extends Service {

    private static OverlayService live;
    private static String lastState = "";
    private static boolean bridgeAlive = false;

    private WindowManager wm;
    private View bubble;
    private LinearLayout panel;
    private TextView panelTitle;
    private TextView playBtn;
    private TextView radioBtn;
    private TextView volumeLabel;
    private android.database.ContentObserver volumeObserver;
    private boolean panelShown = false;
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
        addBubble();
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
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, id)
                : new Notification.Builder(this);
        b.setContentTitle("PodForge")
                .setContentText("الدايرة جاهزة")
                .setSmallIcon(R.drawable.ic_bubble)
                .setContentIntent(pi)
                .setOngoing(true);
        return b.build();
    }

    private int overlayType() {
        return Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
    }

    private void addBubble() {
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
                        if (!moved && System.currentTimeMillis() - downAt < 400) togglePanel();
                        return true;
                }
                return false;
            }
        });
    }

    private TextView roundButton(String text, int sizeDp) {
        TextView t = new TextView(this);
        float d = getResources().getDisplayMetrics().density;
        int s = (int) (sizeDp * d);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(s, s);
        lp.setMargins((int) (4 * d), 0, (int) (4 * d), 0);
        t.setLayoutParams(lp);
        t.setGravity(Gravity.CENTER);
        t.setText(text);
        t.setTextColor(Color.parseColor("#0F3F86"));
        t.setTextSize(16);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.parseColor("#EEF4FF"));
        bg.setStroke((int) (1 * d), Color.parseColor("#DDE6F4"));
        t.setBackground(bg);
        return t;
    }

    private TextView chip(String text) {
        TextView t = new TextView(this);
        float d = getResources().getDisplayMetrics().density;
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 0, (int) (6 * d), 0);
        t.setLayoutParams(lp);
        t.setText(text);
        t.setTextSize(12);
        t.setTextColor(Color.parseColor("#1457C0"));
        t.setPadding((int) (12 * d), (int) (6 * d), (int) (12 * d), (int) (6 * d));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(18 * d);
        bg.setColor(Color.parseColor("#EEF4FF"));
        t.setBackground(bg);
        return t;
    }

    private void buildPanel() {
        float d = getResources().getDisplayMetrics().density;
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        panel.setPadding((int) (14 * d), (int) (14 * d), (int) (14 * d), (int) (14 * d));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(22 * d);
        bg.setColor(Color.WHITE);
        bg.setStroke((int) d, Color.parseColor("#DDE6F4"));
        panel.setBackground(bg);
        panel.setElevation(18 * d);

        panelTitle = new TextView(this);
        panelTitle.setText("PodForge");
        panelTitle.setTextColor(Color.parseColor("#0B1B33"));
        panelTitle.setTextSize(13);
        panelTitle.setSingleLine(true);
        panelTitle.setEllipsize(android.text.TextUtils.TruncateAt.END);
        panelTitle.setPadding(0, 0, 0, (int) (10 * d));
        panel.addView(panelTitle);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        TextView prev = roundButton("⏮", 44);
        playBtn = roundButton("▶", 52);
        TextView next = roundButton("⏭", 44);
        prev.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("prev"); }
        });
        next.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("next"); }
        });
        playBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("toggle"); }
        });
        row.addView(prev);
        row.addView(playBtn);
        row.addView(next);

        RotaryView dial = new RotaryView(this);
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams((int) (72 * d), (int) (72 * d));
        dlp.setMargins((int) (10 * d), 0, 0, 0);
        dial.setLayoutParams(dlp);
        dial.setOnStep(new RotaryView.OnStep() {
            @Override public void onStep(int dir) { command(dir > 0 ? "next" : "prev"); }
        });
        row.addView(dial);
        panel.addView(row);

        radioBtn = chip("راديو");
        radioBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                radioMode = !radioMode;
                radioBtn.setText(radioMode ? "بودكاست" : "راديو");
                command(radioMode ? "radio" : "episodes");
            }
        });
        LinearLayout chipsRow = new LinearLayout(this);
        chipsRow.setOrientation(LinearLayout.HORIZONTAL);
        chipsRow.setPadding(0, (int) (12 * d), 0, (int) (8 * d));
        chipsRow.addView(radioBtn);
        TextView s15 = chip("نوم ١٥");
        TextView s30 = chip("نوم ٣٠");
        TextView s60 = chip("نوم ٦٠");
        TextView cancel = chip("إلغاء التايمر");
        s15.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("sleep:15"); }
        });
        s30.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("sleep:30"); }
        });
        s60.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("sleep:60"); }
        });
        cancel.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { command("sleep:0"); }
        });
        chipsRow.addView(s15);
        chipsRow.addView(s30);
        chipsRow.addView(s60);
        panel.addView(chipsRow);

        TextView volLabel = new TextView(this);
        volLabel.setText("الصوت");
        volLabel.setTextSize(11);
        volLabel.setTextColor(Color.parseColor("#7B8AA5"));
        panel.addView(volLabel);

        /* The volume is the phone's own. Tapping the speaker raises media volume
           by one step with FLAG_SHOW_UI, which is exactly what the side buttons
           do, so the phone's own indicator appears and there is never a second
           slider of ours on screen. Long press lowers it. */
        final AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        final TextView speaker = roundButton("🔊", 44);
        speaker.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (am != null) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
                }
            }
        });
        speaker.setOnLongClickListener(new View.OnLongClickListener() {
            @Override public boolean onLongClick(View v) {
                if (am != null) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI);
                }
                return true;
            }
        });
        LinearLayout volRow = new LinearLayout(this);
        volRow.setOrientation(LinearLayout.HORIZONTAL);
        volRow.setGravity(Gravity.CENTER_VERTICAL);
        volRow.setPadding(0, (int) (10 * d), 0, 0);
        TextView volLabel = new TextView(this);
        volLabel.setText("الصوت");
        volLabel.setTextSize(11);
        volLabel.setTextColor(Color.parseColor("#7B8AA5"));
        volLabel.setPadding(0, 0, (int) (10 * d), 0);
        volRow.addView(volLabel);
        volRow.addView(speaker);
        panel.addView(volRow);
        watchSystemVolume();

        TextView close = chip("إغلاق");
        close.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { togglePanel(); }
        });
        LinearLayout closeRow = new LinearLayout(this);
        closeRow.setGravity(Gravity.CENTER);
        closeRow.setPadding(0, (int) (8 * d), 0, 0);
        closeRow.addView(close);
        panel.addView(closeRow);
    }

    /** Mirrors a volume change made with the phone's own buttons. */
    private void watchSystemVolume() {
        if (volumeObserver != null) return;
        try {
            volumeObserver = new android.database.ContentObserver(new android.os.Handler(getMainLooper())) {
                @Override
                public void onChange(boolean self) {
                    /* nothing of ours to move: the phone draws its own indicator */
                }
            };
            getContentResolver().registerContentObserver(
                    android.provider.Settings.System.CONTENT_URI, true, volumeObserver);
        } catch (Exception ignored) { }
    }

    private void togglePanel() {
        if (panel == null) buildPanel();
        float d = getResources().getDisplayMetrics().density;
        if (!panelShown) {
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    (int) (280 * d), ViewGroup.LayoutParams.WRAP_CONTENT,
                    overlayType(),
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.CENTER;
            try {
                wm.addView(panel, lp);
                panelShown = true;
                applyState();
            } catch (Exception ignored) { }
        } else {
            try {
                wm.removeView(panel);
            } catch (Exception ignored) { }
            panelShown = false;
        }
    }

    private void command(String c) {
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
        if (panelTitle != null && !lastState.isEmpty()) {
            try {
                org.json.JSONObject o = new org.json.JSONObject(lastState);
                String title = o.optString("title", "PodForge");
                panelTitle.setText(title);
                playing = o.optBoolean("playing", playing);
                radioMode = "station".equals(o.optString("kind", ""));
                if (radioBtn != null) radioBtn.setText(radioMode ? "بودكاست" : "راديو");
                if (playBtn != null) playBtn.setText(playing ? "⏸" : "▶");
            } catch (Exception ignored) { }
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
        if (s != null && !s.panelShown) s.togglePanel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        /* Every start is a chance to put the bubble back, which is how the app
           recovers after the permission is granted. */
        if (bubble == null) addBubble();
        return START_STICKY;
    }

    private void toast(String text) {
        try {
            android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show();
        } catch (Exception ignored) { }
    }

    @Override
    public void onDestroy() {
        if (panelShown && panel != null) {
            try { wm.removeView(panel); } catch (Exception ignored) { }
        }
        if (bubble != null) {
            try { wm.removeView(bubble); } catch (Exception ignored) { }
        }
        if (volumeObserver != null) {
            try { getContentResolver().unregisterContentObserver(volumeObserver); } catch (Exception ignored) { }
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
