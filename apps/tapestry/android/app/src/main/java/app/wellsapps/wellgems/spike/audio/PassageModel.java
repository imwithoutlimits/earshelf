package app.wellsapps.wellgems.spike.audio;

import java.util.ArrayList;
import java.util.List;

/**
 * ONE passage as the native session sees it: the text (for the device voice)
 * and its natural-voice audio parts (server-rendered MP3, staged into the app
 * cache by WellGemsAudioPlugin). Pure state and arithmetic, no Android types,
 * so the timeline model is unit-tested on the JVM (PassageModelTest).
 *
 * The web layer (apps/tapestry/src/audio.ts) owns the passage QUEUE — wells,
 * repeat, shuffle, the quiet beat between passages, the sleep timer — and
 * hands the session one passage at a time, exactly as the Finishora spike
 * keeps one document in the session and the listening queue on the web side.
 */
public final class PassageModel {

    /** Where a verse starts inside a natural-voice part (ms from the part's start). */
    public static final class Verse {
        public final int n;
        public final long startMs;
        public Verse(int n, long startMs) { this.n = n; this.startMs = startMs; }
    }

    /** One natural-voice audio part: a staged file:// or https:// URI plus its timing. */
    public static final class Part {
        public final String uri;
        public final long durationMs;
        public final List<Verse> verses;
        public Part(String uri, long durationMs, List<Verse> verses) {
            this.uri = uri == null ? "" : uri;
            this.durationMs = Math.max(0, durationMs);
            this.verses = verses == null ? new ArrayList<>() : new ArrayList<>(verses);
        }
    }

    private String key = "";
    private String title = "";
    private String wellName = "";
    private String text = "";
    private float rate = 1f;
    private final List<Part> parts = new ArrayList<>();

    public void load(String key, String title, String wellName, String text) {
        this.key = key == null ? "" : key;
        this.title = title == null ? "" : title;
        this.wellName = wellName == null ? "" : wellName;
        this.text = text == null ? "" : text;
        parts.clear();
    }

    public void clear() {
        key = ""; title = ""; wellName = ""; text = "";
        parts.clear();
    }

    /** Replaces every part (the web layer hands over what it has for this passage). */
    public void setParts(List<Part> next) {
        parts.clear();
        if (next != null) parts.addAll(next);
    }

    /** Adds (or replaces) the part at index i, leaving later slots empty. */
    public void setPart(int i, Part part) {
        while (parts.size() <= i) parts.add(null);
        parts.set(i, part);
    }

    public boolean hasPart(int i) {
        return i >= 0 && i < parts.size() && parts.get(i) != null;
    }

    public Part part(int i) {
        return hasPart(i) ? parts.get(i) : null;
    }

    /** One past the last part that exists (parts may be missing in the middle: a gap). */
    public int partCount() {
        return parts.size();
    }

    public String key() { return key; }
    public String title() { return title; }
    public String wellName() { return wellName; }
    public String text() { return text; }
    public boolean isEmpty() { return text.isEmpty() && parts.isEmpty(); }

    public void setRate(float rate) { this.rate = Math.max(0.1f, rate); }
    public float rate() { return rate; }

    // ---- device-voice timeline (an estimate: TTS exposes no timeline) --------------

    /** Same model as the web player (apps/tapestry/src/audio.ts): 2.5 * rate words per second. */
    public static int words(String text) {
        if (text == null) return 0;
        int n = 0;
        boolean inWord = false;
        for (int i = 0; i < text.length(); i++) {
            boolean space = Character.isWhitespace(text.charAt(i));
            if (!space && !inWord) n++;
            inWord = !space;
        }
        return Math.max(text.trim().isEmpty() ? 0 : 1, n);
    }

    /** Estimated reading time of the whole passage in ms at the current rate. */
    public long estimatedDurationMs() {
        int w = words(text);
        if (w == 0) return 0;
        return Math.round(w / (2.5 * rate) * 1000d);
    }

    /** Estimated time (ms) at which the character at index c is reached: linear over the text. */
    public long estimatedMsAtChar(int c) {
        int len = Math.max(1, text.length());
        double frac = Math.max(0d, Math.min(1d, (double) c / len));
        return Math.round(frac * estimatedDurationMs());
    }

    /** The character reached at an estimated position: linear over the text, snapped to a word start. */
    public int charAtEstimatedMs(long ms) {
        long duration = estimatedDurationMs();
        if (duration <= 0 || text.isEmpty()) return 0;
        double frac = Math.max(0d, Math.min(1d, (double) ms / duration));
        int c = (int) Math.round(frac * text.length());
        c = Math.max(0, Math.min(text.length(), c));
        while (c > 0 && c < text.length() && !Character.isWhitespace(text.charAt(c - 1))) c--;
        return c;
    }

    // ---- natural-voice timeline ----------------------------------------------------

    /**
     * Whole-passage duration: the sum of the known part durations, with parts not
     * staged yet counted at the mean of the known ones (the web player's rule).
     * Zero when nothing is known yet.
     */
    public long totalMs() {
        long sum = 0;
        int known = 0;
        for (Part p : parts) {
            if (p != null && p.durationMs > 0) { sum += p.durationMs; known++; }
        }
        if (known == 0) return 0;
        long mean = sum / known;
        return sum + (long) (parts.size() - known) * mean;
    }

    /** Playback time before part i begins (sum of the durations known before it). */
    public long elapsedBeforeMs(int i) {
        long sum = 0;
        for (int k = 0; k < i && k < parts.size(); k++) {
            Part p = parts.get(k);
            if (p != null && p.durationMs > 0) sum += p.durationMs;
        }
        return sum;
    }
}
