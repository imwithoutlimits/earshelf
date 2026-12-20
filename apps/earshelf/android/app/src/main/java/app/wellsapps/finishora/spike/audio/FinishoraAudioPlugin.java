package app.wellsapps.finishora.spike.audio;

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
 * JS bridge for the unified media session (plugin name "FinishoraAudio",
 * called from apps/earshelf/src/native/nativePlayer.ts).
 *
 * Foreground-service rule: ONLY play (and skipTo while already playing, which
 * the service itself gates) may start the foreground service. activate,
 * loadDocument, setChunks, setRate and setVoice are configuration: they queue
 * inside PlaybackService without starting it.
 */
@CapacitorPlugin(name = "FinishoraAudio")
public final class FinishoraAudioPlugin extends Plugin {

    @Override
    public void load() {
        PlaybackService.setEventSink((type, index, positionMs, message) -> {
            JSObject event = new JSObject();
            event.put("type", type);
            event.put("index", index);
            event.put("positionMs", positionMs);
            if (message != null) event.put("message", message);
            notifyListeners("playbackEvent", event);
        });
    }

    /** Tap-time warm-up only; deliberately does NOT start the foreground service. */
    @PluginMethod
    public void activate(PluginCall call) {
        requestNotificationPermission();
        call.resolve();
    }

    @PluginMethod
    public void loadDocument(PluginCall call) {
        String title = call.getString("title", "");
        String author = call.getString("author", "");
        List<QueueModel.Utterance> utterances = new ArrayList<>();
        JSArray raw = call.getArray("utterances");
        if (raw != null) {
            for (int i = 0; i < raw.length(); i++) {
                JSONObject item = raw.optJSONObject(i);
                if (item == null) continue;
                utterances.add(new QueueModel.Utterance(
                        item.optString("spoken", ""),
                        item.optLong("pauseAfterMs", 0),
                        item.optString("blockId", ""),
                        item.optString("sectionId", ""),
                        item.optString("kind", "")));
            }
        }
        // Lock-screen card: the shelf cover palette/motif (redrawn natively
        // as media artwork) and the estimated speech duration for the
        // seekbar. Older web builds simply omit them and get defaults.
        int startIndex = call.getInt("startIndex", 0);
        String coverBg = call.getString("coverBg", "");
        String coverInk = call.getString("coverInk", "");
        String coverArt = call.getString("coverArt", "");
        long coverSeed = call.getDouble("coverSeed", 0.0).longValue();
        long estimatedDurationMs = call.getDouble("estimatedDurationMs", 0.0).longValue();
        PlaybackService.submit(getContext(),
                service -> service.loadDocument(title, author, utterances, startIndex,
                        coverBg, coverInk, coverArt, coverSeed, estimatedDurationMs), false);
        call.resolve();
    }

    @PluginMethod
    public void setChunks(PluginCall call) {
        JSArray raw = call.getArray("chunks");
        // Stage base64 cache copies off the main thread, then hand over.
        new Thread(() -> {
            List<QueueModel.Chunk> chunks = new ArrayList<>();
            if (raw != null) {
                for (int i = 0; i < raw.length(); i++) {
                    JSONObject item = raw.optJSONObject(i);
                    if (item == null) continue;
                    String uri = item.optString("url", "");
                    String dataB64 = item.optString("dataB64", "");
                    if ((uri == null || uri.isEmpty()) && dataB64 != null && !dataB64.isEmpty()) {
                        uri = stageChunk(dataB64);
                    }
                    if (uri == null || uri.isEmpty()) continue;
                    List<QueueModel.ChunkItem> items = new ArrayList<>();
                    org.json.JSONArray rawItems = item.optJSONArray("items");
                    if (rawItems != null) {
                        for (int j = 0; j < rawItems.length(); j++) {
                            JSONObject entry = rawItems.optJSONObject(j);
                            if (entry == null) continue;
                            items.add(new QueueModel.ChunkItem(
                                    entry.optInt("index", 0), entry.optLong("startMs", 0)));
                        }
                    }
                    chunks.add(new QueueModel.Chunk(uri, items, item.optLong("durationMs", 0)));
                }
            }
            PlaybackService.submit(getContext(), service -> service.setChunks(chunks), false);
            call.resolve();
        }, "finishora-stage-chunks").start();
    }

    private String stageChunk(String dataB64) {
        try {
            File dir = new File(getContext().getCacheDir(), "spike-audio");
            if (!dir.exists() && !dir.mkdirs()) return null;
            File file = new File(dir, "chunk-" + UUID.randomUUID() + ".audio");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.getDecoder().decode(dataB64));
            }
            return file.toURI().toString();
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void play(PluginCall call) {
        requestNotificationPermission();
        int from = call.getInt("from", 0);
        PlaybackService.submit(getContext(), service -> service.playFrom(from), true);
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
    public void skipTo(PluginCall call) {
        int index = call.getInt("index", 0);
        // The service only continues playback if already playing; a paused
        // skip must not start the foreground service.
        PlaybackService.submit(getContext(), service -> service.skipTo(index),
                PlaybackService.isRunning());
        call.resolve();
    }

    @PluginMethod
    public void seekSeconds(PluginCall call) {
        // Queue math lives in the web layer; native seek is skipTo by index.
        call.resolve();
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        double rate = call.getDouble("rate", 1.0);
        PlaybackService.submit(getContext(), service -> service.setRate((float) rate), false);
        call.resolve();
    }

    @PluginMethod
    public void setVoice(PluginCall call) {
        String voice = call.getString("voice");
        PlaybackService.submit(getContext(), service -> service.setVoice(voice), false);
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
