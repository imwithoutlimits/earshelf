package app.wellsapps.finishora.spike.audio;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import java.io.ByteArrayOutputStream;

/**
 * The shelf cover, redrawn natively for the lock-screen card.
 *
 * Documents have no cover image: in the app each one gets a typographic
 * cover from its id (apps/earshelf/src/components/coverPalette.ts +
 * DocCover.tsx — palette bg/ink and one of six motifs). The web layer
 * passes that exact palette/motif/seed on loadDocument and this class
 * renders the same cover as a PNG bitmap, so the media artwork top-left
 * of the Android card is the book's own cover and the card's dynamic
 * colour follows the book, not a blank placeholder.
 *
 * Geometry mirrors the DocCover SVG viewBox (120x180) scaled x4.
 */
public final class CoverArt {

    public static final int WIDTH = 480;
    public static final int HEIGHT = 720;
    private static final float SCALE = WIDTH / 120f;

    private CoverArt() {}

    /** "#rrggbb" (or "#rgb") to an opaque ARGB int; fallback on bad input. */
    public static int parseColor(String hex, int fallback) {
        if (hex == null) return fallback;
        String s = hex.trim();
        if (!s.startsWith("#")) return fallback;
        try {
            if (s.length() == 7) return 0xFF000000 | Integer.parseInt(s.substring(1), 16);
            if (s.length() == 4) {
                int r = Integer.parseInt(s.substring(1, 2), 16);
                int g = Integer.parseInt(s.substring(2, 3), 16);
                int b = Integer.parseInt(s.substring(3, 4), 16);
                return 0xFF000000 | (r << 20) | (r << 16) | (g << 12) | (g << 8) | (b << 4) | b;
            }
        } catch (NumberFormatException ignored) {
            // fall through to fallback
        }
        return fallback;
    }

    public static boolean isKnownArt(String art) {
        return "sun".equals(art) || "bars".equals(art) || "rings".equals(art)
                || "lines".equals(art) || "dots".equals(art) || "waves".equals(art);
    }

    public static Bitmap render(String title, String author, String bgHex, String inkHex,
                                String art, long seed) {
        int bg = parseColor(bgHex, 0xFF3A444D);
        int ink = parseColor(inkHex, 0xFFF1EFE8);
        Bitmap bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(bg);
        drawMotif(canvas, isKnownArt(art) ? art : "bars", ink, seed);
        drawText(canvas, title, author, ink);
        return bitmap;
    }

    public static byte[] toPng(Bitmap bitmap) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
        return out.toByteArray();
    }

    private static Paint fill(int color, float alpha) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(color);
        paint.setAlpha(Math.round(255 * Math.max(0f, Math.min(1f, alpha))));
        paint.setStyle(Paint.Style.FILL);
        return paint;
    }

    private static Paint stroke(int color, float alpha, float widthSvg) {
        Paint paint = fill(color, alpha);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(widthSvg * SCALE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        return paint;
    }

    private static void rect(Canvas c, float x, float y, float w, float h, Paint p) {
        c.drawRect(x * SCALE, y * SCALE, (x + w) * SCALE, (y + h) * SCALE, p);
    }

    /** Same coordinates as the Art component in DocCover.tsx. */
    private static void drawMotif(Canvas canvas, String art, int ink, long seed) {
        switch (art) {
            case "sun": {
                canvas.drawCircle(60 * SCALE, 128 * SCALE, 34 * SCALE, fill(ink, 1f));
                // The horizon line keeps the gold of the web cover even
                // though the disc behind it is ink-coloured.
                rect(canvas, 14, 132, 92, 3, fill(0xFFC9962F, 1f));
                rect(canvas, 14, 140, 92, 3.5f, fill(ink, 1f));
                rect(canvas, 14, 149, 92, 4, fill(ink, 1f));
                rect(canvas, 14, 159, 92, 4.5f, fill(ink, 1f));
                break;
            }
            case "bars": {
                float[] heights = {22, 40, 28, 58, 46, 70};
                for (int i = 0; i < heights.length; i++) {
                    rect(canvas, 16 + i * 16, 168 - heights[i], 9, heights[i], fill(ink, 0.92f));
                }
                canvas.drawLine(14 * SCALE, 168 * SCALE, 106 * SCALE, 168 * SCALE,
                        stroke(ink, 1f, 1.5f));
                break;
            }
            case "rings": {
                float[] radii = {34, 26, 18, 10};
                for (int i = 0; i < radii.length; i++) {
                    canvas.drawCircle(60 * SCALE, 118 * SCALE, radii[i] * SCALE,
                            stroke(ink, 0.5f + i * 0.15f, 1.4f));
                }
                break;
            }
            case "lines": {
                float[] radii = {38, 31, 24, 17, 10, 4};
                canvas.save();
                canvas.rotate((seed % 5) * 6f, 60 * SCALE, 120 * SCALE);
                for (int i = 0; i < radii.length; i++) {
                    float r = radii[i];
                    canvas.drawOval(new RectF((60 - r - 6) * SCALE, (120 - r) * SCALE,
                                    (60 + r + 6) * SCALE, (120 + r) * SCALE),
                            stroke(ink, 0.4f + i * 0.1f, 1.1f));
                }
                canvas.restore();
                break;
            }
            case "dots": {
                for (int i = 0; i < 49; i++) {
                    int x = i % 7;
                    int y = i / 7;
                    long v = ((seed >> (i % 16)) + x * 3L + y * 5L) % 5;
                    rect(canvas, 22 + x * 11.5f, 84 + y * 11.5f, 9, 9,
                            fill(ink, 0.12f + v * 0.2f));
                }
                break;
            }
            case "waves": {
                Path thick = new Path();
                thick.moveTo(-4 * SCALE, 150 * SCALE);
                thick.cubicTo(30 * SCALE, 120 * SCALE, 50 * SCALE, 160 * SCALE,
                        128 * SCALE, 100 * SCALE);
                canvas.drawPath(thick, stroke(ink, 0.92f, 9f));
                Path thin = new Path();
                thin.moveTo(-4 * SCALE, 168 * SCALE);
                thin.cubicTo(30 * SCALE, 138 * SCALE, 50 * SCALE, 178 * SCALE,
                        128 * SCALE, 118 * SCALE);
                canvas.drawPath(thin, stroke(ink, 0.55f, 3f));
                break;
            }
            default:
                break;
        }
    }

    /** Title top-left like the shelf cover, author small at the foot. */
    private static void drawText(Canvas canvas, String title, String author, int ink) {
        float margin = 14 * SCALE;
        float maxWidth = WIDTH - 2 * margin;
        Paint titlePaint = fill(ink, 1f);
        titlePaint.setTextSize(13 * SCALE);
        titlePaint.setFakeBoldText(true);
        float y = margin + 13 * SCALE;
        for (String line : wrap(title == null ? "" : title.trim(), titlePaint, maxWidth, 4)) {
            canvas.drawText(line, margin, y, titlePaint);
            y += 15.5f * SCALE;
        }
        if (author != null && !author.trim().isEmpty()) {
            Paint authorPaint = fill(ink, 0.85f);
            authorPaint.setTextSize(7.5f * SCALE);
            String line = wrap(author.trim(), authorPaint, maxWidth, 1).get(0);
            canvas.drawText(line, margin, HEIGHT - margin, authorPaint);
        }
    }

    static java.util.List<String> wrap(String text, Paint paint, float maxWidth, int maxLines) {
        java.util.List<String> lines = new java.util.ArrayList<>();
        if (text.isEmpty()) return lines;
        StringBuilder line = new StringBuilder();
        for (String word : text.split("\\s+")) {
            String candidate = line.length() == 0 ? word : line + " " + word;
            if (paint.measureText(candidate) <= maxWidth || line.length() == 0) {
                line = new StringBuilder(candidate);
            } else {
                lines.add(line.toString());
                if (lines.size() == maxLines) return lines;
                line = new StringBuilder(word);
            }
        }
        if (line.length() > 0 && lines.size() < maxLines) lines.add(line.toString());
        return lines;
    }
}
