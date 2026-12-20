package app.wellsapps.finishora.spike;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import app.wellsapps.finishora.spike.audio.FinishoraAudioPlugin;
import app.wellsapps.finishora.spike.audio.PlaybackService;
import app.wellsapps.finishora.spike.nativekit.FinishoraNativePlugin;

/**
 * Finishora spike shell entry point (Capacitor 9) — the ONE MainActivity.
 *
 * TEMPORARY application id: app.wellsapps.finishora.spike. Feasibility spike
 * only: draft PR, never merged/deployed/submitted without Abayomi's approval.
 *
 * Registers both local plugins before the bridge loads the WebView. The
 * Media3 PlaybackService is a standalone Service declared in the manifest;
 * its JS bridge is FinishoraAudioPlugin. Share-menu intents are copied into
 * private storage immediately, before their URI grants expire.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FinishoraNativePlugin.class);
        registerPlugin(FinishoraAudioPlugin.class);
        super.onCreate(savedInstanceState);
        FinishoraNativePlugin.handleIncomingIntent(this, getIntent());
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 4101) PlaybackService.refreshIfRunning();
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // singleTask relaunch: App Links return path + share-menu re-entries.
        FinishoraNativePlugin.handleIncomingIntent(this, intent);
    }
}
