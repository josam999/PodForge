package com.podforge.app;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RectF;
import android.view.View;

/**
 * The ring's icons, drawn as shapes instead of typed characters. A glyph
 * depends on whichever emoji font the phone ships, and the shape then does not
 * match the label under it; these are the same coordinates as the mock page
 * that was checked on screen, so the circle and its label always agree.
 *
 * Every shape is drawn on a 24 by 24 grid and scaled to the size asked for.
 */
final class Icon extends View {

    static final String PLAY = "play";
    static final String PAUSE = "pause";
    static final String NEXT = "next";
    static final String PREV = "prev";
    static final String SPEAKER = "speaker";
    static final String MOON = "moon";
    static final String POWER = "power";
    static final String RADIO = "radio";
    static final String BARS = "bars";
    static final String MIC = "mic";
    static final String X = "x";

    private String name;
    private int color;

    Icon(android.content.Context c, String name, int color) {
        super(c);
        this.name = name;
        this.color = color;
    }

    void set(String name) {
        this.name = name;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float s = Math.min(getWidth(), getHeight());
        float left = (getWidth() - s) / 2f;
        float top = (getHeight() - s) / 2f;
        draw(canvas, name, left, top, s, color);
    }

    /** Draws one icon into a square box of {@code size} pixels at (left, top). */
    static void draw(Canvas c, String name, float left, float top, float size, int color) {
        int save = c.save();
        c.translate(left, top);
        c.scale(size / 24f, size / 24f);

        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(color);
        fill.setStyle(Paint.Style.FILL);

        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setColor(color);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeCap(Paint.Cap.ROUND);

        if (PLAY.equals(name)) {
            Path p = new Path();
            p.moveTo(8f, 5.5f);
            p.lineTo(19f, 12f);
            p.lineTo(8f, 18.5f);
            p.close();
            c.drawPath(p, fill);

        } else if (PAUSE.equals(name)) {
            c.drawRoundRect(new RectF(7f, 5.5f, 10.4f, 18.5f), 1.2f, 1.2f, fill);
            c.drawRoundRect(new RectF(13.6f, 5.5f, 17f, 18.5f), 1.2f, 1.2f, fill);

        } else if (NEXT.equals(name)) {
            Path p = new Path();
            p.moveTo(7f, 5.5f);
            p.lineTo(15.5f, 12f);
            p.lineTo(7f, 18.5f);
            p.close();
            c.drawPath(p, fill);
            c.drawRoundRect(new RectF(16.6f, 5.5f, 19.2f, 18.5f), 1f, 1f, fill);

        } else if (PREV.equals(name)) {
            Path p = new Path();
            p.moveTo(17f, 5.5f);
            p.lineTo(8.5f, 12f);
            p.lineTo(17f, 18.5f);
            p.close();
            c.drawPath(p, fill);
            c.drawRoundRect(new RectF(4.8f, 5.5f, 7.4f, 18.5f), 1f, 1f, fill);

        } else if (SPEAKER.equals(name)) {
            Path p = new Path();
            p.moveTo(4f, 9.5f);
            p.lineTo(8f, 9.5f);
            p.lineTo(13f, 5f);
            p.lineTo(13f, 19f);
            p.lineTo(8f, 14.5f);
            p.lineTo(4f, 14.5f);
            p.close();
            c.drawPath(p, fill);
            stroke.setStrokeWidth(1.8f);
            RectF r1 = new RectF(13f - 4.5f, 12f - 4.5f, 13f + 4.5f, 12f + 4.5f);
            c.drawArc(r1, -55f, 110f, false, stroke);
            stroke.setAlpha(140);
            RectF r2 = new RectF(13f - 7.6f, 12f - 7.6f, 13f + 7.6f, 12f + 7.6f);
            c.drawArc(r2, -55f, 110f, false, stroke);

        } else if (MOON.equals(name)) {
            /* a crescent: one filled disc with a second disc punched out of it */
            int layer = c.saveLayer(0f, 0f, 24f, 24f, null);
            c.drawCircle(11.5f, 12f, 8.5f, fill);
            Paint clear = new Paint(Paint.ANTI_ALIAS_FLAG);
            clear.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.CLEAR));
            c.drawCircle(16.6f, 10.2f, 7.6f, clear);
            c.restoreToCount(layer);

        } else if (POWER.equals(name)) {
            stroke.setStrokeWidth(2f);
            RectF r = new RectF(12f - 6f, 12.8f - 6f, 12f + 6f, 12.8f + 6f);
            c.drawArc(r, -62f, 304f, false, stroke);
            c.drawRoundRect(new RectF(10.9f, 3.2f, 13.1f, 11.8f), 1.1f, 1.1f, fill);

        } else if (RADIO.equals(name)) {
            /* a filled set reads at 17dp where an outline turns to mush: the
               body is solid and the speaker and dial are punched back to the
               white of the button */
            Paint white = new Paint(Paint.ANTI_ALIAS_FLAG);
            white.setColor(0xFFFFFFFF);
            c.drawRoundRect(new RectF(3f, 9.5f, 21f, 20f), 2.2f, 2.2f, fill);
            stroke.setStrokeWidth(1.7f);
            c.drawLine(15.2f, 9.5f, 18.6f, 4.6f, stroke);
            c.drawCircle(7.6f, 14.8f, 2.5f, white);
            c.drawRoundRect(new RectF(12.2f, 13.2f, 18.2f, 14.7f), 0.75f, 0.75f, white);
            c.drawRoundRect(new RectF(12.2f, 16.4f, 18.2f, 17.9f), 0.75f, 0.75f, white);

        } else if (BARS.equals(name)) {
            c.drawRoundRect(new RectF(4.85f, 8.4f, 7.95f, 15.6f), 1.55f, 1.55f, fill);
            c.drawRoundRect(new RectF(10.45f, 5.05f, 13.55f, 18.95f), 1.55f, 1.55f, fill);
            c.drawRoundRect(new RectF(16.05f, 6.95f, 19.15f, 17.05f), 1.55f, 1.55f, fill);

        } else if (MIC.equals(name)) {
            c.drawRoundRect(new RectF(9.2f, 3f, 14.8f, 13.4f), 2.8f, 2.8f, fill);
            stroke.setStrokeWidth(1.9f);
            RectF r = new RectF(12f - 6f, 11.6f - 6f, 12f + 6f, 11.6f + 6f);
            c.drawArc(r, 0f, 180f, false, stroke);
            c.drawRoundRect(new RectF(10.9f, 17.4f, 13.1f, 21f), 1.1f, 1.1f, fill);

        } else if (X.equals(name)) {
            stroke.setStrokeWidth(2.2f);
            c.drawLine(7f, 7f, 17f, 17f, stroke);
            c.drawLine(17f, 7f, 7f, 17f, stroke);
        }

        c.restoreToCount(save);
    }
}
