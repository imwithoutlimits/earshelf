package app.wellsapps.finishora.spike;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import app.wellsapps.finishora.spike.nativekit.FinishoraNativePlugin;

/**
 * Finishora spike shell entry point (Capacitor 9).
 *
 * TEMPORARY application id: app.wellsapps.finishora.spike. Feasibility spike only:
 * never merged, never deployed, never submitted to Play (see the spike delegation note
 * in the pull request description).
 *
 * Registers the local spike plugin kit. The Media3 PlaybackService (spike work item 3)
 * is a standalone Service and needs no registration here.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugin registration must happen before the bridge loads the WebView.
        registerPlugin(FinishoraNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
