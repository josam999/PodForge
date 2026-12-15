package com.podforge.app;

import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The control ring. One big circle in the middle, small circles bursting out
 * around it, and an X underneath to close the ring again. Every small circle
 * is an icon with its label underneath it, never text inside the shape.
 *
 * The ring does not touch the page: each circle sends a command through the
 * host, which passes it to the bridge.
 */
public class Radial extends FrameLayout {

    private final OverlayService host;
    private final float d;
    private final AudioManager am;
    private final TextView playIcon;
    private final TextView modeIcon;
    private final TextView modeLabel;

    Radial(OverlayService h) {
        super(h);
        host = h;
        d = getResources().getDisplayMetrics().density;
        am = (AudioManager) h.getSystemService(Context.AUDIO_SERVICE);
        setClipChildren(false);

        int cx = dp(170);
        int cy = dp(150);
        int r = dp(104);

        /* the big circle: play and pause */
        Node centre = node("▶", null, 96);
        playIcon = centre.icon;
        GradientDrawable big = new GradientDrawable();
        big.setShape(GradientDrawable.OVAL);
        big.setColor(Color.parseColor("#1457C0"));
        big.setStroke(dp(1), Color.parseColor("#0F3F86"));
        centre.icon.setBackground(big);
        centre.icon.setTextColor(Color.WHITE);
        centre.icon.setTextSize(30);
        centre.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.command("toggle"); }
        });
        place(centre.box, cx, cy, 70, 62);
        addView(centre.box);

        /* mode: what the ring and the dial act on */
        Node mode = sat(0, cx, cy, r, "📻", "راديو");
        modeIcon = mode.icon;
        modeLabel = mode.label;
        mode.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.toggleMode(); }
        });

        Node next = sat(60, cx, cy, r, "⏭", "التالي");
        next.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.command("next"); }
        });

        Node speaker = sat(120, cx, cy, r, "🔊", "الصوت");
        speaker.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { raiseVolume(); }
        });
        speaker.box.setOnLongClickListener(new View.OnLongClickListener() {
            @Override public boolean onLongClick(View v) { lowerVolume(); return true; }
        });

        Node sleep = sat(180, cx, cy, r, "🌙", "نوم");
        sleep.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.command("sleep:30"); }
        });
        sleep.box.setOnLongClickListener(new View.OnLongClickListener() {
            @Override public boolean onLongClick(View v) { host.command("sleep:0"); return true; }
        });

        Node remove = sat(-120, cx, cy, r, "⏻", "إلغاء الكرة");
        remove.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.removeBubble(); }
        });

        Node prev = sat(-60, cx, cy, r, "⏮", "السابق");
        prev.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.command("prev"); }
        });

        /* the X underneath, in the same colours, closes the ring */
        Node close = node("✕", "إغلاق", 48);
        close.box.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.closeRing(); }
        });
        place(close.box, cx, cy + r + dp(62), 60, 58);
        addView(close.box);
    }

    /** The page tells us what is playing, so the ring shows the right icon. */
    void sync(boolean radio, boolean playing) {
        if (playIcon != null) playIcon.setText(playing ? "⏸" : "▶");
        if (modeIcon != null) modeIcon.setText(radio ? "🎙" : "📻");
        if (modeLabel != null) modeLabel.setText(radio ? "بودكاست" : "راديو");
    }

    /** The volume is the phone's own, so its indicator is the only one shown. */
    private void raiseVolume() {
        try {
            if (am != null) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
            }
        } catch (Exception ignored) { }
    }

    private void lowerVolume() {
        try {
            if (am != null) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI);
            }
        } catch (Exception ignored) { }
    }

    /** One satellite: icon circle plus its label underneath, placed on the ring. */
    private Node sat(int angleDeg, int cx, int cy, int r, String icon, String label) {
        Node n = node(icon, label, 52);
        double a = Math.toRadians(angleDeg);
        int x = cx + (int) Math.round(Math.sin(a) * r);
        int y = cy - (int) Math.round(Math.cos(a) * r);
        place(n.box, x, y, 76, 74);
        addView(n.box);
        n.box.setScaleX(0.4f);
        n.box.setScaleY(0.4f);
        n.box.setAlpha(0f);
        n.box.animate().scaleX(1f).scaleY(1f).alpha(1f)
                .setStartDelay(20L * Math.abs(angleDeg) / 6L)
                .setDuration(150L).start();
        return n;
    }

    private Node node(String icon, String label, int sizeDp) {
        Node n = new Node();
        LinearLayout box = new LinearLayout(getContext());
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);

        TextView circle = new TextView(getContext());
        int s = dp(sizeDp);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(s, s);
        clp.gravity = Gravity.CENTER_HORIZONTAL;
        circle.setLayoutParams(clp);
        circle.setGravity(Gravity.CENTER);
        circle.setText(icon);
        circle.setTextSize(sizeDp > 80 ? 30 : 18);
        circle.setTextColor(Color.parseColor("#0F3F86"));
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.parseColor("#EEF4FF"));
        bg.setStroke(dp(1), Color.parseColor("#DDE6F4"));
        circle.setBackground(bg);
        circle.setClickable(false);
        box.addView(circle);

        TextView lab = new TextView(getContext());
        lab.setText(label == null ? "" : label);
        lab.setTextSize(10);
        lab.setTextColor(Color.parseColor("#7B8AA5"));
        lab.setGravity(Gravity.CENTER);
        lab.setSingleLine(true);
        lab.setPadding(0, dp(3), 0, 0);
        box.addView(lab);

        box.setClickable(true);
        n.box = box;
        n.icon = circle;
        n.label = lab;
        return n;
    }

    private void place(View v, int cx, int cy, int boxW, int boxH) {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(boxW), dp(boxH));
        lp.leftMargin = cx - dp(boxW) / 2;
        lp.topMargin = cy - dp(boxH) / 2;
        lp.gravity = Gravity.TOP | Gravity.START;
        v.setLayoutParams(lp);
    }

    private int dp(int v) {
        return (int) (v * d);
    }

    static class Node {
        LinearLayout box;
        TextView icon;
        TextView label;
    }
}
