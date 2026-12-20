package app.wellsapps.finishora.spike.nativekit;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityResult;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;

import androidx.browser.customtabs.CustomTabsIntent;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The spike's single Capacitor plugin (spike work item 2): secure store, Custom Tabs,
 * SAF picking, ACTION_SEND intake, and the device speech probe, exposed to the WebView
 * through one JS-callable surface named "FinishoraNative". The app layer talks to it
 * via apps/earshelf/src/native/finishoraNative.ts; the plain web build never loads
 * that module (it only exists behind window.Capacitor).
 */
@CapacitorPlugin(
    name = "FinishoraNative",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class FinishoraNativePlugin extends Plugin {

    /** Spike bridge payloads are base64; anything larger would strain the WebView bridge. */
    private static final int MAX_FILE_BYTES = 64 * 1024 * 1024;

    /** Share received before a JS listener existed (cold start); consumed once by getPendingShare. */
    private JSONObject pendingShare;

    // ---- shell sanity -----------------------------------------------------------

    @PluginMethod
    public void shellInfo(PluginCall call) {
        Context context = getContext();
        JSObject info = new JSObject();
        info.put("platform", "android");
        info.put("appId", context.getPackageName());
        info.put("sdkInt", Build.VERSION.SDK_INT);
        info.put("device", Build.MODEL);
        try {
            PackageInfo pkg = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            info.put("appVersion", pkg.versionName == null ? "unknown" : pkg.versionName);
        } catch (PackageManager.NameNotFoundException e) {
            info.put("appVersion", "unknown");
        }
        call.resolve(info);
    }

    // ---- secure store -----------------------------------------------------------

    @PluginMethod
    public void secureStoreSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("Both a key and a value are required.");
            return;
        }
        try {
            SecureStore.put(getContext(), key, value);
            call.resolve();
        } catch (Exception e) {
            call.reject("The secure store could not be written.", e);
        }
    }

    @PluginMethod
    public void secureStoreGet(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("A key is required.");
            return;
        }
        try {
            JSObject out = new JSObject();
            out.put("value", SecureStore.get(getContext(), key));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("The secure store could not be read.", e);
        }
    }

    @PluginMethod
    public void secureStoreRemove(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("A key is required.");
            return;
        }
        try {
            SecureStore.remove(getContext(), key);
            call.resolve();
        } catch (Exception e) {
            call.reject("The secure store entry could not be removed.", e);
        }
    }

    @PluginMethod
    public void secureStoreKeys(PluginCall call) {
        try {
            JSONArray keys = new JSONArray();
            for (String k : SecureStore.keys(getContext())) keys.put(k);
            JSObject out = new JSObject();
            out.put("keys", keys);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("The secure store keys could not be listed.", e);
        }
    }

    @PluginMethod
    public void secureStoreClear(PluginCall call) {
        try {
            SecureStore.clear(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("The secure store could not be wiped.", e);
        }
    }

    // ---- Custom Tabs ------------------------------------------------------------

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("A url is required.");
            return;
        }
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme)) {
            call.reject("Only web addresses (https://) can be opened.");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No activity is attached.");
            return;
        }
        CustomTabsIntent tabs = new CustomTabsIntent.Builder().setShowTitle(true).build();
        tabs.launchUrl(activity, uri);
        JSObject out = new JSObject();
        out.put("opened", true);
        out.put("url", uri.toString());
        out.put("customTabs", true);
        call.resolve(out);
    }

    // ---- SAF picking ------------------------------------------------------------

    @PluginMethod
    public void pickDocument(PluginCall call) {
        boolean multiple = Boolean.TRUE.equals(call.getBoolean("multiple"));
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
            "application/pdf", "application/epub+zip", "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "text/plain", "text/markdown", "text/html",
            "image/png", "image/jpeg", "image/webp"
        });
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        try {
            startActivityForResult(call, intent, "pickDocumentResult");
        } catch (Exception e) {
            call.reject("The system file picker could not be opened.", e);
        }
    }

    @ActivityCallback
    private void pickDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) return; // the sheet closed while the picker was open
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject out = new JSObject();
            out.put("picked", false);
            out.put("files", new JSONArray());
            call.resolve(out);
            return;
        }
        List<Uri> uris = new ArrayList<>();
        Intent data = result.getData();
        if (data.getData() != null) uris.add(data.getData());
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                Uri uri = data.getClipData().getItemAt(i).getUri();
                if (uri != null) uris.add(uri);
            }
        }
        if (uris.isEmpty()) {
            JSObject out = new JSObject();
            out.put("picked", false);
            out.put("files", new JSONArray());
            call.resolve(out);
            return;
        }
        List<JSONObject> staged = null;
        try {
            // Spike contract: URI intake copies into private storage at once; the JS layer
            // receives byte copies, never content:// URIs. The staged copy is single-use.
            staged = ShareIngest.copyStreams(getContext(), uris);
            JSONArray files = new JSONArray();
            for (JSONObject meta : staged) {
                String stagedPath = meta.getString("path");
                byte[] bytes = ShareIngest.readStaged(getContext(), stagedPath);
                if (bytes.length > MAX_FILE_BYTES) {
                    throw new java.io.IOException("That file is larger than the spike's 64 MB bridge limit: " + meta.getString("name"));
                }
                ShareIngest.deleteStaged(getContext(), stagedPath);
                meta.remove("path");
                meta.put("dataB64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                files.put(meta);
            }
            JSObject out = new JSObject();
            out.put("picked", true);
            out.put("files", files);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("The picked file could not be read.", e);
        } finally {
            if (staged != null) {
                for (JSONObject meta : staged) {
                    String path = meta.optString("path", null);
                    if (path != null) ShareIngest.deleteStaged(getContext(), path);
                }
            }
        }
    }

    // ---- ACTION_SEND intake -----------------------------------------------------

    @Override
    public void load() {
        super.load();
        // A cold-start share arrives as the launch intent, before any JS listener exists:
        // classify it now, stage its files, and keep it for getPendingShare().
        ingest(getActivity().getIntent());
        // ...and never re-deliver the launch intent on configuration changes.
        getActivity().setIntent(new Intent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        ingest(intent);
    }

    private void ingest(Intent intent) {
        JSONObject share;
        try {
            share = ShareIngest.classify(intent);
        } catch (Exception e) {
            share = null;
        }
        if (share == null) return;
        JSONArray streams = share.optJSONArray("streams");
        if (streams != null) {
            try {
                List<Uri> uris = new ArrayList<>();
                for (int i = 0; i < streams.length(); i++) uris.add(Uri.parse(streams.getString(i)));
                List<JSONObject> files = ShareIngest.copyStreams(getContext(), uris);
                share.put("kind", "files");
                share.put("files", new JSONArray(files));
                share.remove("streams");
            } catch (Exception e) {
                // A failed intake must never crash the shell; surface it to the diagnostics panel.
                try {
                    share.put("kind", "files");
                    share.put("error", String.valueOf(e.getMessage()));
                } catch (JSONException ignored) { }
            }
        }
        // One share slot: a newer share replaces one the web layer has not pulled yet.
        pendingShare = share;
        notifyListeners("shareReceived", JSObject.fromJSONObject(share));
    }

    /** Returns (and clears) the share that is waiting. Pull model; events are only a nudge. */
    @PluginMethod
    public void getPendingShare(PluginCall call) {
        JSObject out = new JSObject();
        JSONObject share = pendingShare;
        pendingShare = null;
        if (share == null) {
            out.put("share", JSONObject.NULL);
        } else {
            out.put("share", JSObject.fromJSONObject(share));
        }
        call.resolve(out);
    }

    @PluginMethod
    public void readSharedFile(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("A staged file path is required.");
            return;
        }
        try {
            byte[] bytes = ShareIngest.readStaged(getContext(), path);
            if (bytes.length > MAX_FILE_BYTES) {
                call.reject("That shared file is larger than the spike's 64 MB bridge limit.");
                return;
            }
            JSObject out = new JSObject();
            out.put("name", call.getString("name") == null ? path : call.getString("name"));
            out.put("mime", call.getString("mime") == null ? "application/octet-stream" : call.getString("mime"));
            out.put("dataB64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            call.resolve(out);
        } catch (SecurityException e) {
            call.reject("Blocked: that path is outside the private share folder.");
        } catch (Exception e) {
            call.reject("The shared file could not be read back.", e);
        }
    }

    @PluginMethod
    public void clearSharedFiles(PluginCall call) {
        ShareIngest.clearSharedFiles(getContext());
        call.resolve();
    }

    // ---- device speech probe ----------------------------------------------------

    @PluginMethod
    public void speechProbe(PluginCall call) {
        VoiceProbe.probe(getContext(), result -> call.resolve(JSObject.fromJSONObject(result)));
    }

    @PluginMethod
    public void requestMicPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            JSObject out = new JSObject();
            out.put("granted", true);
            call.resolve(out);
            return;
        }
        requestPermissionForAlias("microphone", call, "micPermissionCallback");
    }

    @PermissionCallback
    private void micPermissionCallback(PluginCall call) {
        JSObject out = new JSObject();
        out.put("granted", getPermissionState("microphone") == PermissionState.GRANTED);
        call.resolve(out);
    }
}
