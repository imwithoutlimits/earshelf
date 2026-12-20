package app.wellsapps.finishora.spike;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import app.wellsapps.finishora.spike.audio.FinishoraAudioPlugin;
import app.wellsapps.finishora.spike.nativekit.FinishoraNativePlugin;

/**
 * Finishora spike shell entry point (Capacitor 9).
 *
 * TEMPORARY application id: app.wellsapps.finishora.spike. Feasibility spike only:
 * never merged, never deployed, never submitted to Play (see the spike delegation note
 * in the pull request description).
 *
 * Registers BOTH local plugins. The Media3 PlaybackService itself is a standalone
 * Service declared in AndroidManifest.xml and needs no registration here, but its JS
 * bridge does: without FinishoraAudioPlugin, every window.Capacitor.Plugins.FinishoraAudio
 * call from nativePlayer.ts would reject with "not implemented".
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugin registration must happen before the bridge loads the WebView.
        registerPlugin(FinishoraNativePlugin.class);
        registerPlugin(FinishoraAudioPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
