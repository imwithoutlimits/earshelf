package app.wellsapps.finishora.spike;

import android.os.Bundle;
import io.capacitor.BridgeActivity;

/**
 * Finishora spike shell entry point (Capacitor 9).
 *
 * TEMPORARY application id: app.wellsapps.finishora.spike. Feasibility spike only:
 * never merged, never deployed, never submitted to Play (see the spike delegation note
 * in the pull request description).
 *
 * The native spike kit (SecureStore, CustomTabs, SAF import, speech probe, the Media3
 * PlaybackService and the two Capacitor plugins) registers itself here; see
 * nativekit/FinishoraNativePlugin and audio/FinishoraAudioPlugin.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
    }
}
