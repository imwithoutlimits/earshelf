package app.wellsapps.wellgems.spike.nativekit;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Platform kit for the WellGems spike (plugin name "WellGemsNative"): the
 * Keystore-backed secure store for the bearer token, and the one runtime
 * permission this app has (POST_NOTIFICATIONS, for the media card).
 *
 * Compared with the Finishora spike's kit this deliberately has NO share-menu
 * intake, document picker, link fetcher or speech-recognizer probe: WellGems
 * imports no files and has no microphone feature. And, like Finishora, there is
 * NO generic open-URL / Custom Tab method — nothing in the shell can be steered
 * to a checkout or portal (D19).
 */
@CapacitorPlugin(name = "WellGemsNative")
public final class WellGemsNativePlugin extends Plugin {

    private SecureStore secureStore;

    private SecureStore store() {
        if (secureStore == null) secureStore = new SecureStore(getContext());
        return secureStore;
    }

    @PluginMethod
    public void secureSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("key and value are required");
            return;
        }
        new Thread(() -> {
            try {
                store().put(key, value);
                call.resolve();
            } catch (Exception e) {
                call.reject("secure store write failed", e);
            }
        }, "wellgems-secure").start();
    }

    @PluginMethod
    public void secureGet(PluginCall call) {
        String key = call.getString("key");
        new Thread(() -> {
            JSObject result = new JSObject();
            try {
                String value = key == null ? null : store().get(key);
                if (value != null) result.put("value", value);
            } catch (Exception ignored) { }
            call.resolve(result);
        }, "wellgems-secure").start();
    }

    @PluginMethod
    public void secureDelete(PluginCall call) {
        String key = call.getString("key");
        new Thread(() -> {
            if (key != null) store().remove(key);
            call.resolve();
        }, "wellgems-secure").start();
    }

    /** Diagnostics: whether the media-card notification permission is granted (Android 13+). */
    @PluginMethod
    public void notificationPermission(PluginCall call) {
        JSObject result = new JSObject();
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                        == PackageManager.PERMISSION_GRANTED;
        result.put("granted", granted);
        result.put("required", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU);
        call.resolve(result);
    }
}
