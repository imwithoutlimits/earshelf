package app.wellsapps.finishora.spike

import android.content.Intent
import android.os.Bundle
import app.wellsapps.finishora.spike.plugins.FileImportPlugin
import app.wellsapps.finishora.spike.plugins.MediaFilesPlugin
import app.wellsapps.finishora.spike.plugins.NativeTtsPlugin
import app.wellsapps.finishora.spike.plugins.NarrationSessionPlugin
import app.wellsapps.finishora.spike.plugins.SecureStoragePlugin
import app.wellsapps.finishora.spike.plugins.SpeechProbePlugin
import com.getcapacitor.BridgeActivity

/**
 * Spike entry activity.
 *
 * All spike plugins live inside the app module and are registered here — the
 * production-grade shared Kotlin layer (packages/native) is a POST-spike
 * deliverable (spec sections 1 and 6). Capacitor 9 draws edge-to-edge by
 * default; safe-area insets are exposed to CSS via viewport-fit=cover
 * (already in the web app's index.html).
 */
class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Narration core (single Media3 session owns both narration paths).
        registerPlugin(NarrationSessionPlugin::class.java)
        registerPlugin(NativeTtsPlugin::class.java)
        registerPlugin(MediaFilesPlugin::class.java)

        // Platform: auth secrets, imports, speech probe (inactive by default).
        registerPlugin(SecureStoragePlugin::class.java)
        registerPlugin(FileImportPlugin::class.java)
        registerPlugin(SpeechProbePlugin::class.java)

        // ACTION_SEND imports must be copied out of the (expiring) URI grant
        // immediately, on the activity thread, before anything else happens.
        FileImportPlugin.handleIncomingIntent(this, intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // singleTask relaunch: App Links return path + share menu re-entries.
        FileImportPlugin.handleIncomingIntent(this, intent)
    }
}
