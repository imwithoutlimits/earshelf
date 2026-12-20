package app.wellsapps.finishora.spike.audio;

import java.util.ArrayList;
import java.util.List;

/**
 * Pure queue math for the native session: utterances, staged audio chunks and
 * the index/timestamp mapping between them. No Android dependencies, so it is
 * unit-tested on the JVM (:app:testReleaseUnitTest). The web layer keeps its
 * own PlaybackQueue as the UI source of truth; play({from})/skipTo re-sync
 * this model after any web-side move.
 */
public final class QueueModel {

    public static final class Utterance {
        public final String spoken;
        public final long pauseAfterMs;
        public final String blockId;
        public final String sectionId;
        public final String kind;

        public Utterance(String spoken, long pauseAfterMs, String blockId, String sectionId, String kind) {
            this.spoken = spoken == null ? "" : spoken;
            this.pauseAfterMs = Math.max(0, pauseAfterMs);
            this.blockId = blockId == null ? "" : blockId;
            this.sectionId = sectionId == null ? "" : sectionId;
            this.kind = kind == null ? "" : kind;
        }
    }

    public static final class ChunkItem {
        public final int index;
        public final long startMs;

        public ChunkItem(int index, long startMs) {
            this.index = index;
            this.startMs = Math.max(0, startMs);
        }
    }

    public static final class Chunk {
        /** https URL or a file:// cache copy staged by the plugin; never both null. */
        public final String uri;
        public final List<ChunkItem> items;
        public final long durationMs;

        public Chunk(String uri, List<ChunkItem> items, long durationMs) {
            this.uri = uri;
            this.items = items == null ? new ArrayList<>() : items;
            this.durationMs = Math.max(0, durationMs);
        }

        public int firstIndex() {
            return items.isEmpty() ? -1 : items.get(0).index;
        }

        public int lastIndex() {
            return items.isEmpty() ? -1 : items.get(items.size() - 1).index;
        }

        public boolean covers(int index) {
            return firstIndex() >= 0 && index >= firstIndex() && index <= lastIndex();
        }

        /** Where an utterance starts inside this chunk (last item at or before it). */
        public long startMsFor(int index) {
            long best = 0;
            for (ChunkItem item : items) {
                if (item.index <= index) best = item.startMs;
                else break;
            }
            return best;
        }

        /** Which utterance a chunk position is inside. */
        public int utteranceAt(long positionMs) {
            int current = firstIndex();
            for (ChunkItem item : items) {
                if (item.startMs <= positionMs) current = item.index;
                else break;
            }
            return current;
        }
    }

    private final List<Utterance> utterances = new ArrayList<>();
    private final List<Chunk> chunks = new ArrayList<>();
    private int index = 0;

    public void load(List<Utterance> next) {
        utterances.clear();
        if (next != null) utterances.addAll(next);
        chunks.clear();
        index = 0;
    }

    public void setChunks(List<Chunk> next) {
        chunks.clear();
        if (next != null) {
            for (Chunk chunk : next) {
                if (chunk != null && chunk.uri != null && !chunk.items.isEmpty()) chunks.add(chunk);
            }
        }
        chunks.sort((a, b) -> Integer.compare(a.firstIndex(), b.firstIndex()));
    }

    public int length() {
        return utterances.size();
    }

    public int index() {
        return index;
    }

    public Utterance current() {
        return index >= 0 && index < utterances.size() ? utterances.get(index) : null;
    }

    public Utterance at(int i) {
        return i >= 0 && i < utterances.size() ? utterances.get(i) : null;
    }

    /** Clamp and set the current index; returns the applied index. */
    public int setIndex(int i) {
        if (utterances.isEmpty()) {
            index = 0;
            return index;
        }
        index = Math.max(0, Math.min(utterances.size() - 1, i));
        return index;
    }

    public boolean advance() {
        if (index + 1 >= utterances.size()) return false;
        index++;
        return true;
    }

    public Chunk chunkCovering(int i) {
        for (Chunk chunk : chunks) {
            if (chunk.covers(i)) return chunk;
        }
        return null;
    }

    /** The next staged chunk that starts after the given index, if any. */
    public Chunk nextChunkAfter(int i) {
        for (Chunk chunk : chunks) {
            if (chunk.firstIndex() > i) return chunk;
        }
        return null;
    }

    // ---- estimated speech timeline (lock-screen seekbar) -------------------
    // Device TTS exposes no timeline, so the session card shows a stable
    // estimate: words at 160 wpm scaled by rate, plus each utterance's
    // pause, with a 250 ms floor so cumulative starts always move forward.
    // Identical model to estimatedSpeechMs in nativePlayer.ts (which hands
    // the total over on loadDocument) and utteranceSeconds in the
    // audio-player package. Estimates only ever place the seekbar and map a
    // scrub back to an utterance; actual speech still advances on TTS done.

    public static int wordCount(String spoken) {
        if (spoken == null) return 0;
        int words = 0;
        boolean inWord = false;
        for (int i = 0; i < spoken.length(); i++) {
            if (Character.isWhitespace(spoken.charAt(i))) {
                inWord = false;
            } else if (!inWord) {
                inWord = true;
                words++;
            }
        }
        return words;
    }

    public static long utteranceEstimateMs(Utterance utterance, float rate) {
        float safeRate = Math.max(0.5f, Math.min(3f, rate <= 0 ? 1f : rate));
        double wordsMs = wordCount(utterance.spoken) * 60_000.0 / 160.0 / safeRate;
        return Math.max(250L, Math.round(wordsMs + utterance.pauseAfterMs));
    }

    /** Estimated position where utterance {@code index} starts. */
    public long estimatedStartMs(int index, float rate) {
        long sum = 0;
        int upto = Math.max(0, Math.min(index, utterances.size()));
        for (int i = 0; i < upto; i++) sum += utteranceEstimateMs(utterances.get(i), rate);
        return sum;
    }

    /** Estimated whole-document duration at this rate (0 when empty). */
    public long estimatedDurationMs(float rate) {
        return estimatedStartMs(utterances.size(), rate);
    }

    /** Which utterance an estimated seekbar position falls inside. */
    public int utteranceAtEstimatedPosition(long positionMs, float rate) {
        if (utterances.isEmpty()) return 0;
        long clamped = Math.max(0, positionMs);
        long start = 0;
        for (int i = 0; i < utterances.size(); i++) {
            long end = start + utteranceEstimateMs(utterances.get(i), rate);
            if (clamped < end) return i;
            start = end;
        }
        return utterances.size() - 1;
    }

    public void clear() {
        utterances.clear();
        chunks.clear();
        index = 0;
    }
}
