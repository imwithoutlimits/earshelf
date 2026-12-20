package app.wellsapps.finishora.spike.audio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

public class QueueModelTest {

    private QueueModel.Utterance u(String spoken) {
        return new QueueModel.Utterance(spoken, 300, "b", "s", "paragraph");
    }

    private QueueModel.Chunk chunk(String uri, int... pairs) {
        java.util.List<QueueModel.ChunkItem> items = new java.util.ArrayList<>();
        for (int i = 0; i < pairs.length; i += 2) items.add(new QueueModel.ChunkItem(pairs[i], pairs[i + 1]));
        return new QueueModel.Chunk(uri, items, 60_000);
    }

    @Test
    public void loadClampsIndexAndAdvancesToEnd() {
        QueueModel q = new QueueModel();
        q.load(Arrays.asList(u("a"), u("b")));
        assertEquals(1, q.setIndex(99));
        assertFalse(q.advance());
        assertEquals(0, q.setIndex(-5));
        assertTrue(q.advance());
        assertEquals("b", q.current().spoken);
    }

    @Test
    public void chunkCoverageAndTimestampMapping() {
        QueueModel q = new QueueModel();
        q.load(Arrays.asList(u("a"), u("b"), u("c"), u("d")));
        q.setChunks(Collections.singletonList(chunk("https://x/1.mp3", 1, 0, 2, 5_000)));
        assertNull(q.chunkCovering(0));
        QueueModel.Chunk c = q.chunkCovering(2);
        assertEquals(5_000, c.startMsFor(2));
        assertEquals(0, c.startMsFor(1));
        assertEquals(1, c.utteranceAt(4_999));
        assertEquals(2, c.utteranceAt(5_000));
        assertNull(q.nextChunkAfter(2));
    }

    @Test
    public void chunksSortAndInvalidChunksDrop() {
        QueueModel q = new QueueModel();
        q.load(Arrays.asList(u("a"), u("b"), u("c")));
        q.setChunks(Arrays.asList(
                chunk("https://x/2.mp3", 2, 0),
                new QueueModel.Chunk(null, Collections.singletonList(new QueueModel.ChunkItem(0, 0)), 1),
                chunk("https://x/1.mp3", 0, 0, 1, 1_000)));
        assertEquals("https://x/1.mp3", q.chunkCovering(0).uri);
        assertEquals(2, q.nextChunkAfter(1).firstIndex());
    }

    @Test
    public void emptyQueueIsSafe() {
        QueueModel q = new QueueModel();
        q.load(Collections.emptyList());
        assertEquals(0, q.setIndex(3));
        assertNull(q.current());
        assertFalse(q.advance());
    }

    private String words(int n) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append("word ");
        return sb.toString().trim();
    }

    @Test
    public void estimatedTimelineMatchesWebModel() {
        QueueModel q = new QueueModel();
        // 160 words = 60 s at 1x + 300 ms pause (u() pause); heading floored
        // only when words+pause fall under 250 ms.
        q.load(Arrays.asList(
                new QueueModel.Utterance("Chapter One", 900, "b", "s", "heading"),
                new QueueModel.Utterance(words(160), 300, "b", "s", "paragraph"),
                new QueueModel.Utterance("", 0, "b", "s", "paragraph")));
        assertEquals(1_650, q.estimatedStartMs(1, 1f));
        assertEquals(61_950, q.estimatedStartMs(2, 1f));
        assertEquals(62_200, q.estimatedDurationMs(1f));
        // Rate scales the words, not the pauses (same as utteranceSeconds).
        assertEquals(31_575, q.estimatedStartMs(2, 2f)); // 1_275 + 30_300
        assertEquals(0, new QueueModel().estimatedDurationMs(1f));
    }

    @Test
    public void seekPositionMapsBackToUtterance() {
        QueueModel q = new QueueModel();
        q.load(Arrays.asList(u(words(16)), u(words(16)), u(words(16))));
        // Each: 16 words = 6 s + 300 ms pause = 6_300 ms.
        assertEquals(0, q.utteranceAtEstimatedPosition(0, 1f));
        assertEquals(0, q.utteranceAtEstimatedPosition(6_299, 1f));
        assertEquals(1, q.utteranceAtEstimatedPosition(6_300, 1f));
        assertEquals(2, q.utteranceAtEstimatedPosition(999_999, 1f));
        assertEquals(0, q.utteranceAtEstimatedPosition(-5, 1f));
        assertEquals(0, new QueueModel().utteranceAtEstimatedPosition(1_000, 1f));
    }

    @Test
    public void wordCountIgnoresExtraWhitespace() {
        assertEquals(0, QueueModel.wordCount(""));
        assertEquals(0, QueueModel.wordCount(null));
        assertEquals(3, QueueModel.wordCount("  one\n two   three "));
    }
}
