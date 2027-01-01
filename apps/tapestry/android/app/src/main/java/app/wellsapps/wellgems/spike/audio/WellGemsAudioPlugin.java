package app.wellsapps.wellgems.spike.audio;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.json.JSONObject;

/**
 * JS bridge for the unified media session (plugin name "WellGemsAudio",
 * called from apps/tapestry/src/native/nativePlayer.ts).
 *
 * Foreground-service rule: ONLY play may start the foreground service.
 * activate, loadPassage, setParts, setPart, setRate and the seeks are
 * configuration: they queue inside PlaybackService without starting it.
 */
@CapacitorPlugin(name = "WellGemsAudio")
public final class WellGemsAudioPlugin extends Plugin {

    @Override
    public void load() {
        PlaybackService.setEventSink(event -> {
            JSObject e = new JSObject();
            e.put("type", event.type);
            if (event.state != null) e.put("state", event.state);
            e.put("engine", event.engine);
            // -1 means "not applicable" on the native side; the web layer reads
            // undefined for those instead of a meaningless number.
            if (event.partIndex >= 0) e.put("partIndex", event.partIndex);
            if (event.positionMs > 0) e.put("positionMs", event.positionMs);
            if (event.durationMs > 0) e.put("durationMs", event.durationMs);
            if (event.elapsedMs > 0) e.put("elapsedMs", event.elapsedMs);
            if (event.totalMs > 0) e.put("totalMs", event.totalMs);
            if (event.charPos >= 0) e.put("charPos", event.charPos);
            if (event.message != null) e.put("message", event.message);
            notifyListeners("playbackEvent", e);
        });
    }

    /** Tap-time warm-up only; deliberately does NOT start the foreground service. */
    @PluginMethod
    public void activate(PluginCall call) {
        requestNotificationPermission();
        call.resolve();
    }

    @PluginMethod
    public void loadPassage(PluginCall call) {
        String key = call.getString("key", "");
        String title = call.getString("title", "");
        String wellName = call.getString("wellName", "");
        String text = call.getString("text", "");
        PlaybackService.submit(getContext(),
                service -> service.loadPassage(key, title, wellName, text, 0), false);
        call.resolve();
    }

    @PluginMethod
    public void setParts(PluginCall call) {
        JSArray raw = call.getArray("parts");
        // Stage base64 copies off the main thread, then hand over.
        new Thread(() -> {
            List<PassageModel.Part> parts = parseParts(raw);
            PlaybackService.submit(getContext(), service -> service.setParts(parts), false);
            call.resolve();
        }, "wellgems-stage-parts").start();
    }

    @PluginMethod
    public void setPart(PluginCall call) {
        int index = call.getInt("index", -1);
        JSONObject raw = call.getObject("part");
        if (index < 0 || raw == null) {
            call.reject("index and part are required");
            return;
        }
        new Thread(() -> {
            JSArray one = new JSArray();
            one.put(raw);
            List<PassageModel.Part> parts = parseParts(one);
            if (!parts.isEmpty()) {
                PassageModel.Part part = parts.get(0);
                PlaybackService.submit(getContext(), service -> service.setPart(index, part), false);
            }
            call.resolve();
        }, "wellgems-stage-part").start();
    }

    /** Parse the web layer's part descriptors, staging any base64 audio into the cache. */
    private List<PassageModel.Part> parseParts(JSArray raw) {
        List<PassageModel.Part> parts = new ArrayList<>();
        if (raw == null) return parts;
        for (int i = 0; i < raw.length(); i++) {
            JSONObject item = raw.optJSONObject(i);
            if (item == null) continue;
            String uri = item.optString("url", "");
            String dataB64 = item.optString("dataB64", "");
            if (uri.isEmpty() && !dataB64.isEmpty()) uri = stagePart(dataB64);
            if (uri.isEmpty()) continue;
            List<PassageModel.Verse> verses = new ArrayList<>();
            org.json.JSONArray rawVerses = item.optJSONArray("verses");
            if (rawVerses != null) {
                for (int j = 0; j < rawVerses.length(); j++) {
                    JSONObject v = rawVerses.optJSONObject(j);
                    if (v == null) continue;
                    verses.add(new PassageModel.Verse(v.optInt("n", 0), v.optLong("startMs", 0)));
                }
            }
            parts.add(new PassageModel.Part(uri, item.optLong("durationMs", 0), verses));
        }
        return parts;
    }

    private String stagePart(String dataB64) {
        try {
            File dir = new File(getContext().getCacheDir(), "spike-audio");
            if (!dir.exists() && !dir.mkdirs()) return "";
            File file = new File(dir, "part-" + UUID.randomUUID() + ".audio");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.getDecoder().decode(dataB64));
            }
            return file.toURI().toString();
        } catch (Exception e) {
            return "";
        }
    }

    @PluginMethod
    public void play(PluginCall call) {
        requestNotificationPermission();
        String engine = call.getString("engine", "device");
        int partIndex = call.getInt("partIndex", 0);
        long partPosMs = call.getDouble("partPosMs", 0.0).longValue();
        int fromChar = call.getInt("fromChar", 0);
        PlaybackService.submit(getContext(),
                service -> service.play(engine, partIndex, partPosMs, fromChar), true);
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        PlaybackService.submit(getContext(), PlaybackService::pause, false);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        PlaybackService.submit(getContext(), PlaybackService::stopAll, false);
        call.resolve();
    }

    @PluginMethod
    public void seekPart(PluginCall call) {
        int partIndex = call.getInt("partIndex", 0);
        long partPosMs = call.getDouble("partPosMs", 0.0).longValue();
        // A seek only continues playback if the service is already playing;
        // a paused seek must not start the foreground service.
        PlaybackService.submit(getContext(), service -> service.seekPart(partIndex, partPosMs), false);
        call.resolve();
    }

    @PluginMethod
    public void seekChar(PluginCall call) {
        int charPos = call.getInt("charPos", 0);
        PlaybackService.submit(getContext(), service -> service.seekChar(charPos), false);
        call.resolve();
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        double rate = call.getDouble("rate", 1.0);
        PlaybackService.submit(getContext(), service -> service.setRate((float) rate), false);
        call.resolve();
    }

    @PluginMethod
    public void describeVoices(PluginCall call) {
        PlaybackService.submit(getContext(), service -> {
            JSObject result = new JSObject();
            result.put("voices", service.describeVoices());
            call.resolve(result);
        }, false);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", PlaybackService.isRunning());
        call.resolve(result);
    }

    /** Android 13+ media-notification permission, asked at first play only. */
    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) return;
        if (getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(),
                    new String[] {Manifest.permission.POST_NOTIFICATIONS}, 4101);
        }
    }
}
