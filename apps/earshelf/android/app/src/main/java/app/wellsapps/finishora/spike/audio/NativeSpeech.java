package app.wellsapps.finishora.spike.audio;

import android.content.Context;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.util.Locale;
import java.util.Set;

/**
 * Android TextToSpeech wrapper for the SPEECH path. Speaks one utterance at a
 * time and reports completion so PlaybackService can apply the pause and
 * advance the queue. All callbacks are delivered on the main thread by TTS.
 */
public final class NativeSpeech {

    public interface Listener {
        void onUtteranceDone(String utteranceId);
        void onUtteranceError(String utteranceId, String message);
    }

    private final Context context;
    private final Listener listener;
    private TextToSpeech tts;
    private boolean ready = false;
    private boolean initFailed = false;
    private float rate = 1f;
    private String voiceName = null;
    private Runnable pendingSpeak = null;

    public NativeSpeech(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    private void ensureEngine() {
        if (tts != null) return;
        tts = new TextToSpeech(context, status -> {
            if (status == TextToSpeech.SUCCESS) {
                ready = true;
                applySettings();
                Runnable pending = pendingSpeak;
                pendingSpeak = null;
                if (pending != null) pending.run();
            } else {
                initFailed = true;
                Runnable pending = pendingSpeak;
                pendingSpeak = null;
                if (pending != null) listener.onUtteranceError("", "Device voice could not start.");
            }
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {}

            @Override
            public void onDone(String utteranceId) {
                listener.onUtteranceDone(utteranceId);
            }

            @Override
            public void onError(String utteranceId) {
                listener.onUtteranceError(utteranceId, "Device voice failed on this sentence.");
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                listener.onUtteranceError(utteranceId, "Device voice failed on this sentence (" + errorCode + ").");
            }

            @Override
            public void onStop(String utteranceId, boolean interrupted) {
                // Stop is our own pause/skip; PlaybackService owns what happens next.
            }
        });
    }

    private void applySettings() {
        if (tts == null || !ready) return;
        tts.setSpeechRate(rate);
        if (voiceName != null) {
            Set<Voice> voices = tts.getVoices();
            if (voices != null) {
                for (Voice voice : voices) {
                    if (voiceName.equals(voice.getName())) {
                        tts.setVoice(voice);
                        break;
                    }
                }
            }
        }
    }

    /** Speak one utterance; utteranceId echoes back through the listener. */
    public void speak(String text, String utteranceId) {
        ensureEngine();
        Runnable run = () -> {
            Bundle params = new Bundle();
            params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, utteranceId);
            int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
            if (result == TextToSpeech.ERROR) {
                listener.onUtteranceError(utteranceId, "Device voice could not speak this sentence.");
            }
        };
        if (ready) run.run();
        else if (initFailed) listener.onUtteranceError(utteranceId, "Device voice is unavailable on this phone.");
        else pendingSpeak = run;
    }

    public void stop() {
        pendingSpeak = null;
        if (tts != null) tts.stop();
    }

    public boolean isSpeaking() {
        return tts != null && tts.isSpeaking();
    }

    public void setRate(float rate) {
        this.rate = Math.max(0.5f, Math.min(3f, rate));
        applySettings();
    }

    public void setVoice(String voiceName) {
        this.voiceName = voiceName;
        applySettings();
    }

    /** en-NG availability probe data for diagnostics; never speaks. */
    public String describeVoices() {
        ensureEngine();
        if (!ready) return "tts-not-ready";
        int enNg = tts.isLanguageAvailable(Locale.forLanguageTag("en-NG"));
        Set<Voice> voices = tts.getVoices();
        return "en-NG=" + enNg + " voices=" + (voices == null ? 0 : voices.size());
    }

    public void shutdown() {
        pendingSpeak = null;
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
            ready = false;
        }
    }
}
