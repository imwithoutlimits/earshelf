package app.wellsapps.wellgems.spike.audio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/**
 * The native session's timeline model (PassageModel): the device-voice
 * estimate the lock-screen seekbar shows, and the natural-voice totals the
 * card reports. Runs in CI as part of :app:testReleaseUnitTest.
 */
public class PassageModelTest {

    private static PassageModel.Part part(long durationMs, long... verseStarts) {
        java.util.List<PassageModel.Verse> verses = new java.util.ArrayList<>();
        for (int i = 0; i < verseStarts.length; i++) verses.add(new PassageModel.Verse(i + 1, verseStarts[i]));
        return new PassageModel.Part("file:///part.mp3", durationMs, verses);
    }

    @Test
    public void wordsCountsWhitespaceSeparatedWords() {
        assertEquals(0, PassageModel.words(""));
        assertEquals(0, PassageModel.words("   "));
        assertEquals(1, PassageModel.words("Faith"));
        assertEquals(5, PassageModel.words("  Now faith is  sure confidence "));
    }

    @Test
    public void deviceVoiceEstimateFollowsTheWebPlayersModel() {
        PassageModel p = new PassageModel();
        p.load("HEB.11.1", "Hebrews 11:1", "Faith", "Now faith is confidence in what we hope for");
        // 9 words at 2.5 words/second = 3.6 s; the web player uses the same 2.5 * rate.
        assertEquals(3600, p.estimatedDurationMs());
        p.setRate(2f);
        assertEquals(1800, p.estimatedDurationMs());
    }

    @Test
    public void estimatedCharAndTimeRoundTripOnWordStarts() {
        PassageModel p = new PassageModel();
        String text = "Now faith is confidence";
        p.load("HEB.11.1", "Hebrews 11:1", "Faith", text);
        long half = p.estimatedMsAtChar(text.indexOf("confidence"));
        assertEquals(text.indexOf("confidence"), p.charAtEstimatedMs(half));
        assertEquals(0, p.charAtEstimatedMs(-5));
        assertEquals(text.length(), p.charAtEstimatedMs(Long.MAX_VALUE));
    }

    @Test
    public void partsCanBeStagedWithGapsAndTotalsUseTheMeanForUnknownOnes() {
        PassageModel p = new PassageModel();
        p.load("HEB.11", "Hebrews 11", "Faith", "text");
        p.setPart(0, part(10_000, 0, 4_000));
        p.setPart(2, part(20_000, 0));
        assertEquals(3, p.partCount());
        assertTrue(p.hasPart(0));
        assertFalse(p.hasPart(1));
        assertNull(p.part(1));
        assertTrue(p.hasPart(2));
        // Known: 10 s + 20 s; the unknown middle part counts at the mean (15 s).
        assertEquals(45_000, p.totalMs());
        assertEquals(0, p.elapsedBeforeMs(0));
        assertEquals(10_000, p.elapsedBeforeMs(1));
        assertEquals(10_000, p.elapsedBeforeMs(2));
    }

    @Test
    public void setPartsReplacesEverything() {
        PassageModel p = new PassageModel();
        p.load("k", "t", "w", "text");
        p.setParts(Arrays.asList(part(1000), part(2000)));
        assertEquals(2, p.partCount());
        assertEquals(3000, p.totalMs());
        p.setParts(Collections.emptyList());
        assertEquals(0, p.partCount());
        assertEquals(0, p.totalMs());
        p.clear();
        assertTrue(p.isEmpty());
    }

    @Test
    public void emptyPassageHasNoTimeline() {
        PassageModel p = new PassageModel();
        assertTrue(p.isEmpty());
        assertEquals(0, p.estimatedDurationMs());
        assertEquals(0, p.charAtEstimatedMs(1000));
        assertEquals(0, p.totalMs());
    }
}
