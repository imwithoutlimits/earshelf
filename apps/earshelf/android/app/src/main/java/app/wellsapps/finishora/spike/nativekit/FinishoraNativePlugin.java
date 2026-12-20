package app.wellsapps.finishora.spike.nativekit;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Platform kit for the spike (plugin name "FinishoraNative"): Keystore-backed
 * secure store for the bearer token, share-menu import intake, and the
 * en-NG SpeechRecognizer probe. Deliberately NO generic open-URL / Custom Tab
 * method: nothing in the shell can be steered to a checkout or portal (D19).
 */
@CapacitorPlugin(name = "FinishoraNative")
public final class FinishoraNativePlugin extends Plugin {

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
        }, "finishora-secure").start();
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
        }, "finishora-secure").start();
    }

    @PluginMethod
    public void secureDelete(PluginCall call) {
        String key = call.getString("key");
        new Thread(() -> {
            if (key != null) store().remove(key);
            call.resolve();
        }, "finishora-secure").start();
    }

    /** Drain share-menu imports copied into private storage by MainActivity. */
    @PluginMethod
    public void drainPendingImports(PluginCall call) {
        new Thread(() -> {
            JSArray imports = new JSArray();
            File dir = new File(getContext().getFilesDir(), "spike-shares");
            File[] files = dir.listFiles();
            if (files != null) {
                for (File file : files) {
                    try {
                        JSONObject item = new JSONObject();
                        String name = file.getName();
                        int sep = name.indexOf("__");
                        item.put("name", sep >= 0 ? name.substring(sep + 2) : name);
                        item.put("mime", mimeForName(item.getString("name")));
                        if (name.endsWith(".txt") && sep >= 0 && name.substring(sep + 2).endsWith(".shared.txt")) {
                            item.put("text", new String(Files.readAllBytes(file.toPath()),
                                    java.nio.charset.StandardCharsets.UTF_8));
                        } else {
                            item.put("dataB64", Base64.encodeToString(
                                    Files.readAllBytes(file.toPath()), Base64.NO_WRAP));
                        }
                        imports.put(item);
                    } catch (Exception ignored) {
                        // Skip an unreadable share; delete it below either way.
                    } finally {
                        //noinspection ResultOfMethodCallIgnored
                        file.delete();
                    }
                }
            }
            JSObject result = new JSObject();
            result.put("imports", imports);
            call.resolve(result);
        }, "finishora-imports").start();
    }

    private static String mimeForName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".epub")) return "application/epub+zip";
        if (lower.endsWith(".docx")) {
            return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        }
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        return "text/plain";
    }

    /** Native SAF picker: copy survives WebView/activity recreation. */
    @PluginMethod
    public void pickDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
                "application/pdf", "application/epub+zip", "application/msword",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "text/plain", "text/markdown", "text/html"});
        startActivityForResult(call, intent, "pickResult");
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        int queued = 0;
        try {
            if (result.getResultCode() == android.app.Activity.RESULT_OK
                    && result.getData() != null && result.getData().getData() != null) {
                File dir = new File(getContext().getFilesDir(), "spike-shares");
                if (dir.exists() || dir.mkdirs()) {
                    if (copyUri(getActivity(), dir, result.getData().getData())) queued = 1;
                }
            }
        } catch (Exception ignored) { }
        if (call != null) {
            JSObject r = new JSObject(); r.put("queued", queued); call.resolve(r);
        }
    }

    /** Speech probe: recognizer availability + en-NG support. Never records. */
    @PluginMethod
    public void speechProbe(PluginCall call) {
        JSObject result = new JSObject();
        boolean available = SpeechRecognizer.isRecognitionAvailable(getContext());
        result.put("recognitionAvailable", available);
        result.put("onDeviceAvailable",
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext()));
        result.put("micPermissionGranted", ContextCompat.checkSelfPermission(
                getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED);
        if (available && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                SpeechRecognizer recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                recognizer.checkRecognitionSupport(
                        new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-NG"),
                        getContext().getMainExecutor(),
                        new RecognitionSupportCallback() {
                            @Override
                            public void onSupportResult(RecognitionSupport support) {
                                List<String> installed = support.getInstalledOnDeviceLanguages();
                                List<String> supported = support.getSupportedOnDeviceLanguages();
                                result.put("enNgInstalled", installed != null
                                        && installed.stream().anyMatch(l -> l.equalsIgnoreCase("en-NG")));
                                result.put("enNgSupported", supported != null
                                        && supported.stream().anyMatch(l -> l.equalsIgnoreCase("en-NG")));
                                recognizer.destroy();
                                call.resolve(result);
                            }

                            @Override
                            public void onError(int error) {
                                result.put("supportError", error);
                                recognizer.destroy();
                                call.resolve(result);
                            }
                        });
                return;
            } catch (RuntimeException e) {
                result.put("supportError", String.valueOf(e.getMessage()));
            }
        }
        call.resolve(result);
    }

    /** Mic permission is requested ONLY from the diagnostics probe. */
    @PluginMethod
    public void requestMicPermission(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        if (getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(),
                    new String[] {Manifest.permission.RECORD_AUDIO}, 4102);
        }
        JSObject result = new JSObject();
        result.put("granted", false);
        result.put("requested", true);
        call.resolve(result);
    }

    /**
     * Copy ACTION_SEND / SEND_MULTIPLE payloads into private storage
     * immediately (URI grants expire). Called by MainActivity on create and
     * onNewIntent. Returns how many items were queued.
     */
    public static int handleIncomingIntent(android.app.Activity activity, Intent intent) {
        if (intent == null) return 0;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return 0;
        }
        File dir = new File(activity.getFilesDir(), "spike-shares");
        if (!dir.exists() && !dir.mkdirs()) return 0;
        int queued = 0;
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> uris = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                    : legacyStreamList(intent);
            if (uris != null) {
                for (Uri uri : uris) if (copyUri(activity, dir, uri)) queued++;
            }
        } else {
            Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                    : legacyStream(intent);
            if (uri != null && copyUri(activity, dir, uri)) queued++;
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (queued == 0 && text != null && !text.trim().isEmpty()) {
                try {
                    File file = new File(dir, UUID.randomUUID() + "__shared.shared.txt");
                    Files.write(file.toPath(), text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    queued++;
                } catch (Exception ignored) {
                    // Best-effort intake; the picker path remains.
                }
            }
        }
        return queued;
    }

    @SuppressWarnings("deprecation")
    private static Uri legacyStream(Intent intent) {
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> legacyStreamList(Intent intent) {
        return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
    }

    private static boolean copyUri(android.app.Activity activity, File dir, Uri uri) {
        if (uri == null) return false;
        String name = "shared-file";
        try (android.database.Cursor cursor = activity.getContentResolver()
                .query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (idx >= 0 && cursor.getString(idx) != null) name = cursor.getString(idx);
            }
        } catch (Exception ignored) {
            // Fall through with the default name.
        }
        name = name.replaceAll("[^A-Za-z0-9._-]", "_");
        File dest = new File(dir, UUID.randomUUID() + "__" + name);
        try (InputStream in = activity.getContentResolver().openInputStream(uri);
             FileOutputStream out = new FileOutputStream(dest)) {
            if (in == null) return false;
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            return true;
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            dest.delete();
            return false;
        }
    }
}
