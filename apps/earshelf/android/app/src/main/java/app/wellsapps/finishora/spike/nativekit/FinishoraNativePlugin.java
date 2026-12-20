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
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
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
     * Fetch a user-supplied article URL natively. WebView fetch is CORS-bound
     * and the server article endpoint rejects the Capacitor origin signed-out
     * (AUTH-P0), so link import in the shell goes through here: no CORS, no
     * auth, http(s) only, private/loopback hosts blocked, 2 MB cap.
     */
    @PluginMethod
    public void fetchUrl(PluginCall call) {
        String raw = call.getString("url");
        if (raw == null || raw.trim().isEmpty()) {
            call.reject("url is required");
            return;
        }
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(raw.trim());
                for (int hop = 0; hop <= 5; hop++) {
                    String scheme = url.getProtocol();
                    if (!"http".equals(scheme) && !"https".equals(scheme)) {
                        call.reject("Only http and https links can be imported.");
                        return;
                    }
                    for (InetAddress addr : InetAddress.getAllByName(url.getHost())) {
                        if (addr.isLoopbackAddress() || addr.isSiteLocalAddress()
                                || addr.isLinkLocalAddress() || addr.isAnyLocalAddress()) {
                            call.reject("That link points to a private address and cannot be imported.");
                            return;
                        }
                    }
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(20000);
                    conn.setRequestProperty("User-Agent",
                            "Mozilla/5.0 (Linux; Android) FinishoraSpike/0.1");
                    conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,text/plain");
                    int status = conn.getResponseCode();
                    if (status >= 300 && status < 400) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (location == null || hop == 5) {
                            call.reject("That link redirected too many times.");
                            return;
                        }
                        url = new URL(url, location);
                        continue;
                    }
                    if (status < 200 || status >= 300) {
                        call.reject("That page returned HTTP " + status + ".");
                        return;
                    }
                    String contentType = conn.getContentType();
                    Charset charset = StandardCharsets.UTF_8;
                    if (contentType != null) {
                        for (String part : contentType.split(";")) {
                            String p = part.trim().toLowerCase(Locale.ROOT);
                            if (p.startsWith("charset=")) {
                                try { charset = Charset.forName(p.substring(8).replace("\"", "")); }
                                catch (Exception ignored) { /* keep UTF-8 */ }
                            }
                        }
                    }
                    ByteArrayOutputStream body = new ByteArrayOutputStream();
                    try (InputStream in = conn.getInputStream()) {
                        byte[] buffer = new byte[64 * 1024];
                        int read;
                        while ((read = in.read(buffer)) > 0) {
                            body.write(buffer, 0, read);
                            if (body.size() > 2 * 1024 * 1024) {
                                call.reject("That page is too large to import.");
                                return;
                            }
                        }
                    }
                    JSObject result = new JSObject();
                    result.put("html", new String(body.toByteArray(), charset));
                    result.put("finalUrl", url.toString());
                    result.put("contentType", contentType);
                    result.put("status", status);
                    call.resolve(result);
                    return;
                }
                call.reject("That link redirected too many times.");
            } catch (Exception e) {
                call.reject("Could not fetch that link: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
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
