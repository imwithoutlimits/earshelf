package app.wellsapps.finishora.spike.audio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** Pure-JVM tests for the native queue mirror (:app:testReleaseUnitTest, no device needed). */
public class QueueModelTest {

    private static QueueModel.Item item(String spoken, long pauseMs, String block, String section, String kind) {
        return new QueueModel.Item(spoken, pauseMs, block, section, kind);
    }

    private static List<QueueModel.Item> sample() {
        List<QueueModel.Item> items = new ArrayList<>();
        items.add(item("Four spoken words here", 1000, "b1", "s1", "paragraph"));
        items.add(item("Two words", 0, "b2", "s1", "paragraph"));
        items.add(item("Another sentence with five words total", 500, "b3", "s2", "paragraph"));
        items.add(item("Heading", 0, "b4", "s2", "heading"));
        items.add(item("Last block words", 0, "b5", "s3", "paragraph"));
        return items;
    }

    @Test
    public void emptyQueueClampsToZeroAndHasNoCurrent() {
        QueueModel q = new QueueModel();
        q.load(new ArrayList<>(), 5);
        assertEquals(0, q.length());
        assertEquals(0, q.setIndex(9));
        assertNull(q.current());
        assertTrue(q.isEmpty());
    }

    @Test
    public void setIndexClampsToTheQueueBounds() {
        QueueModel q = new QueueModel();
        q.load(sample(), -4);
        assertEquals(0, q.index());
        assertEquals(4, q.setIndex(9));
        assertEquals(2, q.setIndex(2));
    }

    @Test
    public void sectionRangesGroupConsecutiveSameSectionUtterances() {
        QueueModel q = new QueueModel();
        q.load(sample(), 0);
        List<int[]> ranges = q.sectionRanges();
        assertEquals(3, ranges.size());
        assertEquals(0, ranges.get(0)[0]);
        assertEquals(1, ranges.get(0)[1]);
        assertEquals(2, ranges.get(1)[0]);
        assertEquals(3, ranges.get(1)[1]);
        assertEquals(4, ranges.get(2)[0]);
        assertEquals(4, ranges.get(2)[1]);
        assertEquals(1, q.sectionRangeOf(3));
    }

    @Test
    public void utteranceSecondsFollowsWordsPauseAndRate() {
        QueueModel.Item fourWords = item("Four spoken words here", 1000, "b", "s", "paragraph");
        // 4 words at 160 wpm = 1.5 s, plus the unscaled 1 s pause.
        assertEquals(2.5, QueueModel.utteranceSeconds(fourWords, 1), 1e-9);
        assertEquals(1.25, QueueModel.utteranceSeconds(fourWords, 2), 1e-9);
    }

    @Test
    public void seekSecondsWalksUtteranceDurations() {
        QueueModel q = new QueueModel();
        q.load(sample(), 0);
        // Any forward seek past the first utterance's 2.5 s of audio lands on index 1...
        assertEquals(1, q.seekSeconds(2.0, 1));
        // ...and a long forward seek from there walks most of the queue.
        q.load(sample(), 1);
        assertEquals(4, q.seekSeconds(30, 1));
        // Backwards seeks clamp at the start of the document.
        q.load(sample(), 3);
        assertEquals(0, q.seekSeconds(-30, 1));
    }

    @Test
    public void remainingSecondsShrinkAndTotalSecondsScaleWithRate() {
        QueueModel q = new QueueModel();
        q.load(sample(), 0);
        double total = q.totalSeconds(1);
        assertTrue(total > 0);
        q.load(sample(), 2);
        assertTrue(q.remainingSeconds(1) < total);
        q.load(sample(), 0);
        double totalAtDoubleSpeed = q.totalSeconds(2);
        double pauseTotal = (1000 + 0 + 500 + 0 + 0) / 1000.0; // pauses are NOT scaled by rate
        assertTrue(totalAtDoubleSpeed > pauseTotal);
        assertTrue(totalAtDoubleSpeed < total);
    }
}
