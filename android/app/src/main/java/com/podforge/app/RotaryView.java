package com.podforge.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;

/**
 * The small dial. Dragging around the ring turns it; every quarter turn steps
 * one item forward or back, and the knob springs back so it can be turned again.
 */
public class RotaryView extends View {

    public interface OnStep { void onStep(int dir); }

    private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint knob = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF ring = new RectF();
    private float angle = 0f;
    private float lastTouch = 0f;
    private boolean dragging = false;
    private float stepAcc = 0f;
    private OnStep listener;

    public RotaryView(Context c) {
        super(c);
        track.setStyle(Paint.Style.STROKE);
        track.setStrokeWidth(dp(10));
        track.setColor(Color.parseColor("#EEF4FF"));
        fill.setStyle(Paint.Style.STROKE);
        fill.setStrokeWidth(dp(10));
        fill.setStrokeCap(Paint.Cap.ROUND);
        fill.setColor(Color.parseColor("#1457C0"));
        knob.setColor(Color.WHITE);
        setLayerType(View.LAYER_TYPE_SOFTWARE, null);
    }

    public void setOnStep(OnStep l) { this.listener = l; }

    private float dp(float v) { return v * getResources().getDisplayMetrics().density; }

    @Override
    protected void onDraw(Canvas c) {
        float pad = dp(10);
        ring.set(pad, pad, getWidth() - pad, getHeight() - pad);
        c.drawArc(ring, 0, 360, false, track);
        c.drawArc(ring, -90, angle, false, fill);
        float r = ring.width() / 2f;
        float cx = getWidth() / 2f;
        float cy = getHeight() / 2f;
        double rad = Math.toRadians(-90 + angle);
        float kx = cx + (float) (r * Math.cos(rad));
        float ky = cy + (float) (r * Math.sin(rad));
        c.drawCircle(kx, ky, dp(8), knob);
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        float cx = getWidth() / 2f;
        float cy = getHeight() / 2f;
        double a = Math.toDegrees(Math.atan2(e.getY() - cy, e.getX() - cx));
        switch (e.getAction()) {
            case MotionEvent.ACTION_DOWN:
                dragging = true;
                lastTouch = (float) a;
                stepAcc = 0f;
                return true;
            case MotionEvent.ACTION_MOVE:
                if (!dragging) return true;
                float d = (float) a - lastTouch;
                if (d > 180) d -= 360;
                if (d < -180) d += 360;
                lastTouch = (float) a;
                angle += d;
                stepAcc += d;
                while (stepAcc >= 60) {
                    stepAcc -= 60;
                    if (listener != null) listener.onStep(1);
                }
                while (stepAcc <= -60) {
                    stepAcc += 60;
                    if (listener != null) listener.onStep(-1);
                }
                invalidate();
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                dragging = false;
                angle = 0f;
                invalidate();
                return true;
        }
        return super.onTouchEvent(e);
    }
}
