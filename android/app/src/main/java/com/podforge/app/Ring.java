package com.podforge.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The control ring: one big circle with six small circles evenly around it and
 * an X underneath.
 *
 * Every position is set in onLayout from the numbers below, the same numbers
 * the mock page was checked with. Nothing here depends on margins, gravity or
 * a parent's measured width, because that is what collapsed the first attempt
 * into a column.
 */
public class Ring extends ViewGroup {

    /* geometry, in dp, measured from the mock at 390x844 */
    static final int BOX_W = 320;
    static final int BOX_H = 410;
    static final float CX = 160f;      /* centre of the ring inside the box */
    static final float CY = 145f;
    static final float R = 118f;       /* radius the small circles sit on */
    static final float SMALL = 54f;    /* small circle diameter */
    static final float BIG = 92f;      /* big circle diameter */
    static final float CLOSE_D = 44f;  /* the X underneath */
    static final float CLOSE_Y = 363f; /* its centre, directly under the big one */
    static final float ICON = 26f;     /* icon size inside a small circle */
    static final float BIG_ICON = 34f;

    static final int BLUE = 0xFF1457C0;
    static final int DEEP = 0xFF0F3F86;
    static final int PALE = 0xFFEEF4FF;
    static final int STROKE = 0xFFDDE6F4;
    static final int LABEL = 0xFF7B8AA5;

    private static final float[] ANGLE = {0f, 60f, 120f, 180f, 240f, 300f};
    private static final String[] ICONS = {
            Icon.RADIO, Icon.NEXT, Icon.SPEAKER, Icon.MOON, Icon.POWER, Icon.PREV};
    private static final String[] LABELS = {
            "راديو", "التالي", "الصوت", "نوم", "إلغاء الكرة", "السابق"};

    private final OverlayService host;
    private final float d;
    private final AudioManager am;
    private final View[] node = new View[6];
    private final Icon[] nodeIcon = new Icon[6];
    private final TextView[] nodeLabel = new TextView[6];
    private final BigCircle big;
    private final Icon closeIcon;
    private final View closeBox;

    Ring(OverlayService h) {
        super(h);
        host = h;
        d = getResources().getDisplayMetrics().density;
        am = (AudioManager) h.getSystemService(Context.AUDIO_SERVICE);
        setClipChildren(false);
        setClipToPadding(false);

        for (int i = 0; i < 6; i++) {
            FrameLayout circle = new FrameLayout(h);
            GradientDrawable bg = new GradientDrawable();
            bg.setShape(GradientDrawable.OVAL);
            bg.setColor(PALE);
            bg.setStroke(Math.round(d), STROKE);
            circle.setBackground(bg);
            Icon ic = new Icon(h, ICONS[i], DEEP);
            FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(dp(ICON), dp(ICON));
            ilp.gravity = Gravity.CENTER;
            circle.addView(ic, ilp);

            TextView label = new TextView(h);
            label.setText(LABELS[i]);
            label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
            label.setTextColor(LABEL);
            label.setGravity(Gravity.CENTER);
            label.setMaxLines(2);
            label.setMaxWidth(dp(100));
            label.setPadding(0, dp(3), 0, 0);

            LinearLayout box = new LinearLayout(h);
            box.setOrientation(LinearLayout.VERTICAL);
            box.setGravity(Gravity.CENTER_HORIZONTAL);
            box.addView(circle, new LinearLayout.LayoutParams(dp(SMALL), dp(SMALL)));
            box.addView(label, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            box.setClickable(true);
            box.setTag(Integer.valueOf(i));
            box.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { tap(((Integer) v.getTag()).intValue()); }
            });

            node[i] = box;
            nodeIcon[i] = ic;
            nodeLabel[i] = label;
            addView(box);
        }

        big = new BigCircle(h);
        big.setClickable(true);
        big.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.command("toggle"); }
        });
        addView(big);

        FrameLayout closeCircle = new FrameLayout(h);
        GradientDrawable cbg = new GradientDrawable();
        cbg.setShape(GradientDrawable.OVAL);
        cbg.setColor(Color.WHITE);
        cbg.setStroke(Math.round(d), STROKE);
        closeCircle.setBackground(cbg);
        closeIcon = new Icon(h, Icon.X, DEEP);
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(dp(22), dp(22));
        clp.gravity = Gravity.CENTER;
        closeCircle.addView(closeIcon, clp);

        TextView closeLabel = new TextView(h);
        closeLabel.setText("إغلاق");
        closeLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        closeLabel.setTextColor(LABEL);
        closeLabel.setGravity(Gravity.CENTER);
        closeLabel.setPadding(0, dp(3), 0, 0);

        LinearLayout close = new LinearLayout(h);
        close.setOrientation(LinearLayout.VERTICAL);
        close.setGravity(Gravity.CENTER_HORIZONTAL);
        close.addView(closeCircle, new LinearLayout.LayoutParams(dp(CLOSE_D), dp(CLOSE_D)));
        close.addView(closeLabel, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        close.setClickable(true);
        close.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { host.closeRing(); }
        });
        closeBox = close;
        addView(close);

        /* the burst: each circle arrives from the middle, a beat apart */
        for (int i = 0; i < 6; i++) {
            node[i].setAlpha(0f);
            node[i].setScaleX(0.4f);
            node[i].setScaleY(0.4f);
            node[i].animate().alpha(1f).scaleX(1f).scaleY(1f)
                    .setStartDelay(30L * i).setDuration(160L).start();
        }
        close.setAlpha(0f);
        close.animate().alpha(1f).setStartDelay(200L).setDuration(160L).start();
    }

    private void tap(int i) {
        switch (i) {
            case 0: host.toggleMode(); break;
            case 1: host.command("next"); break;
            case 2: raiseVolume(); break;
            case 3: host.command("sleep:30"); break;
            case 4: host.removeBubble(); break;
            case 5: host.command("prev"); break;
        }
    }

    /** The volume is the phone's own, so its indicator is the only one shown. */
    private void raiseVolume() {
        try {
            if (am != null) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
            }
        } catch (Exception ignored) { }
    }

    /** The page tells us what is playing, so the ring shows the right icon. */
    void sync(boolean radio, boolean playing) {
        if (big != null) big.setPlaying(playing);
        if (nodeIcon != null && nodeIcon[0] != null) {
            nodeIcon[0].set(radio ? Icon.MIC : Icon.RADIO);
            nodeLabel[0].setText(radio ? "بودكاست" : "راديو");
        }
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        int w = dp(BOX_W);
        int h = dp(BOX_H);
        setMeasuredDimension(w, h);
        int childW = MeasureSpec.makeMeasureSpec(w, MeasureSpec.AT_MOST);
        int childH = MeasureSpec.makeMeasureSpec(h, MeasureSpec.UNSPECIFIED);
        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child == big) {
                /* a plain View measures itself to nothing: give it its size */
                int exact = MeasureSpec.makeMeasureSpec(dp(BIG), MeasureSpec.EXACTLY);
                child.measure(exact, exact);
            } else {
                child.measure(childW, childH);
            }
        }
    }

    @Override
    protected void onLayout(boolean changed, int l, int t, int r, int b) {
        float cx = dp(CX);
        float cy = dp(CY);
        float radius = dp(R);
        for (int i = 0; i < 6; i++) {
            double a = Math.toRadians(ANGLE[i]);
            float nx = cx + (float) Math.sin(a) * radius;
            float ny = cy - (float) Math.cos(a) * radius;
            place(node[i], nx, ny - dp(SMALL) / 2f);
        }
        View bigView = big;
        int bw = bigView.getMeasuredWidth();
        int bh = bigView.getMeasuredHeight();
        bigView.layout(Math.round(cx - bw / 2f), Math.round(cy - bh / 2f),
                Math.round(cx + bw / 2f), Math.round(cy + bh / 2f));
        place(closeBox, cx, dp(CLOSE_Y) - dp(CLOSE_D) / 2f);
    }

    /** Puts a node's circle centre at (x, y); its label hangs underneath. */
    private void place(View v, float x, float y) {
        int w = v.getMeasuredWidth();
        int h = v.getMeasuredHeight();
        int left = Math.round(x - w / 2f);
        int top = Math.round(y);
        v.layout(left, top, left + w, top + h);
    }

    private int dp(float v) {
        return Math.round(v * d);
    }

    /** The big circle: the disc, and play or pause in white. */
    static class BigCircle extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        private boolean playing = true;

        BigCircle(Context c) {
            super(c);
            fill.setColor(BLUE);
            edge.setColor(DEEP);
            edge.setStyle(Paint.Style.STROKE);
            edge.setStrokeWidth(c.getResources().getDisplayMetrics().density);
        }

        void setPlaying(boolean p) {
            playing = p;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas c) {
            float w = getWidth();
            float h = getHeight();
            float r = Math.min(w, h) / 2f;
            c.drawCircle(w / 2f, h / 2f, r, fill);
            c.drawCircle(w / 2f, h / 2f, r - edge.getStrokeWidth() / 2f, edge);
            float s = r * 34f / 46f;
            Icon.draw(c, playing ? Icon.PAUSE : Icon.PLAY,
                    w / 2f - s / 2f, h / 2f - s / 2f, s, Color.WHITE);
        }
    }
}
