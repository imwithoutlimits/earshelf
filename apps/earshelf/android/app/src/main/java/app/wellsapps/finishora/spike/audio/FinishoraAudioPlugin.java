package app.wellsapps.finishora.spike.audio;

import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The JS bridge of the unified media session (spike work item 3).
 * apps/earshelf/src/native/nativePlayer.ts calls these methods and listens for
 * "playbackEvent"; the app-level player API (play/pause/seek/...) is unchanged for the
 * rest of the app, which keeps the whole UI layer working untouched.
 */
@CapacitorPlugin(name = "FinishoraAudio")
public class FinishoraAudioPlugin extends Plugin {

    private static final String AUDIO_STAGING = "spike-audio";

    @Override
    public void load() {
        PlaybackService.setEventSink((type, index, positionMs, message) -> {
            JSObject data = new JSObject();
            data.put("type", type);
            data.put("index", index);
            data.put("positionMs", positionMs);
            if (message != null) data.put("message", message);
            notifyListeners("playbackEvent", data);
        });
    }

    /** Called from a tap, before anything is awaited: starts the session service so audio focus is warm. */
    @PluginMethod
    public void activate(PluginCall call) {
        PlaybackService.submit(getContext(), () -> { });
        call.resolve();
    }

    @PluginMethod
    public void loadDocument(PluginCall call) {
        String documentId = call.getString("documentId");
        String title = call.getString("title");
        String author = call.getString("author");
        JSArray utterances = call.getArray("utterances");
        if (documentId == null || utterances == null) {
            call.reject("A documentId and an utterance list are required.");
            return;
        }
        List<QueueModel.Item> items = new ArrayList<>();
        try {
            for (int i = 0; i < utterances.length(); i++) {
                JSONObject u = utterances.getJSONObject(i);
                items.add(new QueueModel.Item(
                        u.optString("spoken", ""),
                        (long) u.optDouble("pauseAfterMs", 0),
                        u.optString("blockId", ""),
                        u.optString("sectionId", ""),
                        u.optString("kind", "")));
            }
        } catch (JSONException e) {
            call.reject("The utterance list could not be read.", e);
            return;
        }
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.loadDocument(documentId, title == null ? "" : title, author == null ? "" : author, items);
        });
        call.resolve();
    }

    @PluginMethod
    public void setChunks(PluginCall call) {
        JSArray chunks = call.getArray("chunks");
        if (chunks == null) {
            call.reject("A chunk list is required.");
            return;
        }
        // Staging writes multi-megabyte chunk copies: off the main thread, then the
        // session is updated on its own thread via submit.
        getBridge().execute(() -> {
            try {
                List<NativeChunk> list = stageChunks(chunks);
                PlaybackService.submit(getContext(), () -> {
                    PlaybackService svc = PlaybackService.instance();
                    if (svc != null) svc.setChunks(list);
                });
                call.resolve();
            } catch (Exception e) {
                call.reject("The audio chunks could not be staged.", e);
            }
        });
    }

    private List<NativeChunk> stageChunks(JSArray chunks) throws JSONException, IOException {
        List<NativeChunk> list = new ArrayList<>();
        for (int i = 0; i < chunks.length(); i++) {
            JSONObject c = chunks.getJSONObject(i);
            String url = c.optString("url", null);
            String localPath = null;
            String dataB64 = c.optString("dataB64", null);
            if (dataB64 != null) {
                File dir = new File(getContext().getCacheDir(), AUDIO_STAGING);
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("Could not create the audio cache folder.");
                File file = new File(dir, "chunk-" + UUID.randomUUID());
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(Base64.decode(dataB64, Base64.NO_WRAP));
                }
                localPath = file.getPath();
            }
            List<NativeChunk.ItemRef> items = new ArrayList<>();
            org.json.JSONArray itemsArr = c.optJSONArray("items");
            if (itemsArr != null) {
                for (int k = 0; k < itemsArr.length(); k++) {
                    JSONObject it = itemsArr.getJSONObject(k);
                    items.add(new NativeChunk.ItemRef(it.optInt("index", 0), (long) it.optDouble("startMs", 0)));
                }
            }
            list.add(new NativeChunk(url, localPath, items, (long) c.optDouble("durationMs", 0)));
        }
        return list;
    }

    @PluginMethod
    public void play(PluginCall call) {
        Integer from = call.getInt("from");
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.playFrom(from);
        });
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.pausePlayback();
        });
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.stopAll();
        });
        call.resolve();
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        Double rate = call.getDouble("rate");
        if (rate == null) {
            call.reject("A rate is required.");
            return;
        }
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.setRate(rate);
        });
        call.resolve();
    }

    @PluginMethod
    public void setVoice(PluginCall call) {
        String voice = call.getString("voice");
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.setVoice(voice);
        });
        call.resolve();
    }

    @PluginMethod
    public void seekSeconds(PluginCall call) {
        Double seconds = call.getDouble("seconds");
        if (seconds == null) {
            call.reject("A seconds value is required.");
            return;
        }
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.seekSeconds(seconds);
        });
        call.resolve();
    }

    @PluginMethod
    public void skipTo(PluginCall call) {
        Integer index = call.getInt("index");
        if (index == null) {
            call.reject("An index is required.");
            return;
        }
        PlaybackService.submit(getContext(), () -> {
            PlaybackService svc = PlaybackService.instance();
            if (svc != null) svc.skipTo(index);
        });
        call.resolve();
    }

    /** Synchronous snapshot: no cross-thread round trip needed for the diagnostics panel. */
    @PluginMethod
    public void getState(PluginCall call) {
        PlaybackService.Snapshot s = PlaybackService.currentSnapshot();
        JSObject out = new JSObject();
        out.put("status", s.status);
        out.put("index", s.index);
        out.put("length", s.length);
        out.put("playing", s.playing);
        call.resolve(out);
    }
}
