package app.wellsapps.finishora.spike.audio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CoverArtTest {

    @Test
    public void parsesShelfPaletteHex() {
        assertEquals(0xFFC9962F, CoverArt.parseColor("#c9962f", 0));
        assertEquals(0xFFF1EFE8, CoverArt.parseColor("#f1efe8", 0));
        assertEquals(0xFFFFFFFF, CoverArt.parseColor("#fff", 0));
        assertEquals(0xFF000000, CoverArt.parseColor("not-a-colour", 0xFF000000));
        assertEquals(0xFF000000, CoverArt.parseColor(null, 0xFF000000));
    }

    @Test
    public void knowsTheSixShelfMotifs() {
        for (String art : new String[] {"sun", "bars", "rings", "lines", "dots", "waves"}) {
            assertTrue(art, CoverArt.isKnownArt(art));
        }
        assertFalse(CoverArt.isKnownArt("photo"));
        assertFalse(CoverArt.isKnownArt(null));
    }
}
