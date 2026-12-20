package app.wellsapps.finishora.spike.audio;

import java.util.ArrayList;
import java.util.List;

/**
 * Pure-logic mirror of packages/audio-player queue.ts for the native side of the
 * unified session (spike work item 3). No Android imports, so it runs under the plain
 * JVM unit tests (:app:testReleaseUnitTest). The JS layer keeps its own PlaybackQueue
 * for the UI snapshot; this copy is what the PlaybackService actually advances.
 */
public final class QueueModel {

    public static final class Item {
        public final String spoken;
        public final long pauseAfterMs;
        public final String blockId;
        public final String sectionId;
        public final String kind;

        public Item(String spoken, long pauseAfterMs, String blockId, String sectionId, String kind) {
            this.spoken = spoken == null ? "" : spoken;
            this.pauseAfterMs = pauseAfterMs;
            this.blockId = blockId == null ? "" : blockId;
            this.sectionId = sectionId == null ? "" : sectionId;
            this.kind = kind == null ? "" : kind;
        }
    }

    private static final double WORDS_PER_SECOND = 160.0 / 60.0;

    private final List<Item> items = new ArrayList<>();
    private int i = 0;

    public void load(List<Item> newItems, int start) {
        items.clear();
        if (newItems != null) items.addAll(newItems);
        setIndex(start);
    }

    public int length() { return items.size(); }

    public boolean isEmpty() { return items.isEmpty(); }

    public int index() { return i; }

    public Item current() { return items.isEmpty() ? null : items.get(i); }

    public List<Item> items() { return items; }

    public int setIndex(int n) {
        i = items.isEmpty() ? 0 : Math.min(Math.max(0, n), items.size() - 1);
        return i;
    }

    /** Consecutive runs of one sectionId, as [start, end] index pairs covering the queue. */
    public List<int[]> sectionRanges() {
        List<int[]> out = new ArrayList<>();
        int k = 0;
        while (k < items.size()) {
            String sid = items.get(k).sectionId;
            int end = k;
            while (end + 1 < items.size() && items.get(end + 1).sectionId.equals(sid)) end++;
            out.add(new int[] { k, end });
            k = end + 1;
        }
        return out;
    }

    /** The index of the section range that contains the given utterance (last range as fallback). */
    public int sectionRangeOf(int index) {
        List<int[]> ranges = sectionRanges();
        for (int r = 0; r < ranges.size(); r++) {
            if (index >= ranges.get(r)[0] && index <= ranges.get(r)[1]) return r;
        }
        return Math.max(0, ranges.size() - 1);
    }

    /** Same estimate as packages/audio-player queue.ts: words at 160 wpm, pauses unscaled by rate. */
    public static double utteranceSeconds(Item u, double rate) {
        double words = 1;
        String[] parts = u.spoken.trim().split("\\s+");
        if (parts.length > 0 && !parts[0].isEmpty()) words = parts.length;
        return words / (WORDS_PER_SECOND * Math.max(0.25, rate)) + u.pauseAfterMs / 1000.0;
    }

    /** Time-based seek, walking utterance durations exactly like the web queue does. */
    public int seekSeconds(double seconds, double rate) {
        double remaining = Math.abs(seconds);
        int k = i;
        int dir = seconds < 0 ? -1 : 1;
        while (remaining > 0) {
            int n = k + dir;
            if (n < 0 || n >= items.size()) break;
            k = n;
            remaining -= utteranceSeconds(items.get(dir == 1 ? k - 1 : k), rate);
        }
        return setIndex(k);
    }

    public double remainingSeconds(double rate) {
        double s = 0;
        for (int k = i; k < items.size(); k++) s += utteranceSeconds(items.get(k), rate);
        return s;
    }

    public double totalSeconds(double rate) {
        double s = 0;
        for (Item item : items) s += utteranceSeconds(item, rate);
        return s;
    }
}
