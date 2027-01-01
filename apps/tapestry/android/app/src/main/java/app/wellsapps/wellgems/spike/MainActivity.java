package app.wellsapps.wellgems.spike;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import app.wellsapps.wellgems.spike.audio.PlaybackService;
import app.wellsapps.wellgems.spike.audio.WellGemsAudioPlugin;
import app.wellsapps.wellgems.spike.nativekit.WellGemsNativePlugin;

/**
 * WellGems spike shell entry point (Capacitor 9) — the ONE MainActivity.
 *
 * TEMPORARY application id: app.wellsapps.wellgems.spike. Feasibility spike
 * only: draft PR, never merged/deployed/submitted without approval.
 *
 * Registers both local plugins before the bridge loads the WebView. The
 * Media3 PlaybackService is a standalone Service declared in the manifest;
 * its JS bridge is WellGemsAudioPlugin. Unlike the Finishora spike there is no
 * share-menu intake to copy on create (WellGems imports no files); the only
 * incoming intent of interest is the App Links return path (post-go, AUTH-P1/P2).
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WellGemsNativePlugin.class);
        registerPlugin(WellGemsAudioPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        // The media card is requested at the first play command; once granted,
        // redraw it so the card appears without another play.
        if (requestCode == 4101) PlaybackService.refreshIfRunning();
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // singleTask relaunch: App Links return path (OAuth / magic link from a
        // Custom Tab). Handled post-go; the intent is kept so the bridge can read it.
    }
}
