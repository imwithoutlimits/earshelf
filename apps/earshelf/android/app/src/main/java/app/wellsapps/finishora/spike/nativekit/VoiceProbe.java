package app.wellsapps.finishora.spike.nativekit;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Spike probe of the device speech stack (spike work item 2).
 *
 * Feeds the diagnostics panel: which TTS engines and voices the device offers (the
 * "device voice" fallback path that Commit 3 routes through the Media3 session),
 * whether speech recognition exists (voice assistant input), and the microphone
 * permission state. The probe never speaks and never records; RECORD_AUDIO is only
 * requested when the tester taps the permission button in the diagnostics panel.
 */
public final class VoiceProbe {

    private static final int MAX_LISTED_VOICES = 60;
    private static final long INIT_TIMEOUT_SECONDS = 5;

    public interface Callback {
        void onResult(JSONObject result);
    }

    private VoiceProbe() { }

    public static void probe(Context ctx, Callback callback) {
        JSONObject result = new JSONObject();
        try {
            result.put("recognizerAvailable", SpeechRecognizer.isRecognitionAvailable(ctx));
            boolean micGranted = ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            result.put("micPermission", micGranted ? "granted" : "denied");
        } catch (JSONException | RuntimeException e) {
            try { result.put("probeError", String.valueOf(e.getMessage())); } catch (JSONException ignored) { }
        }

        CountDownLatch done = new CountDownLatch(1);
        final AtomicReference<TextToSpeech> holder = new AtomicReference<>(null);
        try {
            TextToSpeech tts = new TextToSpeech(ctx.getApplicationContext(), status -> {
                try {
                    result.put("tts", describe(holder.get(), status));
                } catch (JSONException ignored) { }
                done.countDown();
            });
            holder.set(tts);
        } catch (RuntimeException e) {
            try { result.put("ttsError", String.valueOf(e.getMessage())); } catch (JSONException ignored) { }
            done.countDown();
        }

        boolean finished;
        try {
            finished = done.await(INIT_TIMEOUT_SECONDS, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            finished = false;
        }
        if (!finished) {
            try { result.put("ttsTimeout", true); } catch (JSONException ignored) { }
        }
        TextToSpeech tts = holder.get();
        if (tts != null) tts.shutdown();
        callback.onResult(result);
    }

    private static JSONObject describe(TextToSpeech tts, int status) throws JSONException {
        JSONObject out = new JSONObject();
        out.put("initStatus", status == TextToSpeech.SUCCESS ? "success" : "failed(" + status + ")");
        if (tts == null || status != TextToSpeech.SUCCESS) return out;
        String engine = tts.getDefaultEngine();
        out.put("engine", engine == null ? "unknown" : engine);
        List<TextToSpeech.EngineInfo> engines = tts.getEngines();
        JSONArray engineNames = new JSONArray();
        if (engines != null) for (TextToSpeech.EngineInfo info : engines) engineNames.put(info.name);
        out.put("engines", engineNames);
        Voice defaultVoice = tts.getDefaultVoice();
        out.put("defaultVoice", defaultVoice == null ? JSONObject.NULL : defaultVoice.getName());
        Set<Voice> voices = tts.getVoices();
        int total = voices == null ? 0 : voices.size();
        out.put("voiceCount", total);
        // The full list stays on the device; the bridge carries a capped sample.
        JSONArray listed = new JSONArray();
        if (voices != null) {
            for (Voice voice : voices) {
                if (listed.length() >= MAX_LISTED_VOICES) break;
                JSONObject v = new JSONObject();
                v.put("name", voice.getName());
                Locale locale = voice.getLocale();
                v.put("locale", locale == null ? "" : locale.toLanguageTag());
                v.put("quality", voice.getQuality());
                v.put("networkRequired", voice.isNetworkConnectionRequired());
                listed.put(v);
            }
        }
        out.put("voices", listed);
        return out;
    }
}
