package app.wellsapps.wellgems.spike.audio;

import android.content.Context;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.util.Locale;
import java.util.Set;

/**
 * Android TextToSpeech for the WellGems DEVICE-voice path. One passage is one
 * utterance; the engine reports word ranges (onRangeStart, API 26+) so the
 * highlighted word can follow the voice, and reports completion so the web
 * layer can apply its own quiet beat and move to the next passage.
 *
 * Voice selection mirrors the web player (apps/tapestry/src/audio.ts): an
 * English (US) voice, preferring the natural-sounding ones, else any English
 * voice. Rate is the person's chosen speed as a plain multiplier (0.5 - 2).
 * All callbacks arrive on the main thread, as TextToSpeech delivers them.
 */
public final class NativeSpeech {

    public interface Listener {
        /** The voice reached the character range [start, end) of the spoken text. */
        void onRange(String utteranceId, int start, int end);
        void onDone(String utteranceId);
        void onError(String utteranceId, String message);
    }

    private final Context context;
    private final Listener listener;
    private TextToSpeech tts;
    private boolean ready = false;
    private boolean initFailed = false;
    private float rate = 1f;
    private Runnable pendingSpeak = null;
    private String pendingUtteranceId = null;
    private String selectedVoiceDesc = "none";
    private Locale locale = Locale.forLanguageTag("en-US");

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
                String pendingId = pendingUtteranceId;
                pendingSpeak = null;
                pendingUtteranceId = null;
                if (pending != null) listener.onError(pendingId == null ? "" : pendingId, "Device voice could not start.");
            }
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) { }

            @Override
            public void onDone(String utteranceId) {
                listener.onDone(utteranceId);
            }

            @Override
            public void onError(String utteranceId) {
                listener.onError(utteranceId, "The device voice failed on this passage.");
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                listener.onError(utteranceId, "The device voice failed on this passage (" + errorCode + ").");
            }

            @Override
            public void onRangeStart(String utteranceId, int start, int end, int frame) {
                listener.onRange(utteranceId, start, end);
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
        Voice chosen = selectVoice();
        if (chosen != null) {
            tts.setVoice(chosen);
            locale = chosen.getLocale();
            selectedVoiceDesc = chosen.getName() + "|" + locale.toLanguageTag();
        } else {
            int result = tts.setLanguage(locale);
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.ENGLISH);
                selectedVoiceDesc = "language-fallback|en";
            } else {
                selectedVoiceDesc = "language|" + locale.toLanguageTag();
            }
        }
    }

    /** A natural-sounding en-US voice, else any en-US voice, else any English voice. */
    private Voice selectVoice() {
        Set<Voice> voices = tts.getVoices();
        if (voices == null || voices.isEmpty()) return null;
        Voice english = null;
        for (Voice voice : voices) {
            String tag = voice.getLocale().toLanguageTag();
            if ("en-US".equalsIgnoreCase(tag)) {
                String name = voice.getName().toLowerCase(Locale.ROOT);
                if (name.contains("natural") || name.contains("google") || name.contains("samantha")
                        || name.contains("aria") || name.contains("jenny")) return voice;
                if (english == null || voice.getQuality() > english.getQuality()) english = voice;
            }
        }
        if (english != null) return english;
        for (Voice voice : voices) {
            if ("en".equals(voice.getLocale().getLanguage())) return voice;
        }
        return null;
    }

    /** Speak the text; the utteranceId echoes back through every listener callback. */
    public void speak(String text, String utteranceId) {
        ensureEngine();
        Runnable run = () -> {
            Bundle params = new Bundle();
            int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
            if (result == TextToSpeech.ERROR) {
                listener.onError(utteranceId, "The device voice could not read this passage.");
            }
        };
        if (ready) run.run();
        else if (initFailed) listener.onError(utteranceId, "The device voice is unavailable on this phone.");
        else { pendingSpeak = run; pendingUtteranceId = utteranceId; }
    }

    public void stop() {
        pendingSpeak = null;
        pendingUtteranceId = null;
        if (tts != null) tts.stop();
    }

    public boolean isSpeaking() {
        return tts != null && tts.isSpeaking();
    }

    public void setRate(float rate) {
        this.rate = Math.max(0.5f, Math.min(2f, rate));
        applySettings();
    }

    /** Device voices + the selected one, for diagnostics; never speaks. */
    public String describeVoices() {
        ensureEngine();
        if (!ready) return "tts-not-ready";
        applySettings();
        Set<Voice> voices = tts.getVoices();
        StringBuilder out = new StringBuilder();
        out.append("en-US=").append(tts.isLanguageAvailable(Locale.forLanguageTag("en-US")))
           .append(" selected=").append(selectedVoiceDesc)
           .append(" voices=[");
        if (voices != null) {
            boolean first = true;
            for (Voice voice : voices) {
                if (!"en".equals(voice.getLocale().getLanguage())) continue;
                if (!first) out.append(", ");
                first = false;
                out.append(voice.getName()).append("|").append(voice.getLocale().toLanguageTag())
                   .append("|q").append(voice.getQuality());
            }
        }
        return out.append("]").toString();
    }

    public void shutdown() {
        pendingSpeak = null;
        pendingUtteranceId = null;
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
            ready = false;
        }
    }
}
