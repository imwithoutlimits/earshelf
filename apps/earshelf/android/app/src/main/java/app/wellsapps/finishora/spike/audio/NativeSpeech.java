package app.wellsapps.finishora.spike.audio;

import android.content.Context;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The Android TextToSpeech path of the unified session (spike work item 3): the
 * device-voice fallback that plays when no server audio chunk covers the current
 * utterance. The PlaybackService owns pacing (pauseAfterMs) and advancement; this class
 * only speaks one utterance at a time and reports completion. Stopped utterances fire
 * onStop (never onDone), so pausing can never advance the queue.
 */
final class NativeSpeech {

    interface Listener {
        void onDone(int utteranceIndex);

        void onError(String message);
    }

    private TextToSpeech tts;
    private final Listener listener;
    private final AtomicBoolean ready = new AtomicBoolean(false);
    private final AtomicBoolean failed = new AtomicBoolean(false);
    private final AtomicInteger seq = new AtomicInteger(0);
    private volatile int currentIndex = -1;
    private volatile float rate = 1.0f;
    private volatile String voiceName = null;
    private Runnable pendingSpeak;

    NativeSpeech(Context context, Listener listener) {
        this.listener = listener;
        tts = new TextToSpeech(context.getApplicationContext(), status -> {
            ready.set(status == TextToSpeech.SUCCESS);
            if (!ready.get()) {
                failed.set(true);
                listener.onError("The device voice could not start.");
                return;
            }
            applyVoice();
            tts.setSpeechRate(rate);
            Runnable pending = pendingSpeak;
            pendingSpeak = null;
            if (pending != null) pending.run();
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) { }

            @Override
            public void onDone(String utteranceId) {
                int idx = currentIndex;
                currentIndex = -1;
                listener.onDone(idx);
            }

            @Override
            public void onError(String utteranceId) {
                listener.onError("The device voice stopped mid-sentence.");
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onError(String utteranceId, int errorCode) {
                listener.onError("The device voice stopped mid-sentence (" + errorCode + ").");
            }
        });
    }

    boolean available() { return ready.get() && !failed.get(); }

    void setRate(double r) {
        rate = (float) r;
        if (ready.get()) tts.setSpeechRate(rate);
    }

    void setVoice(String name) {
        voiceName = name;
        if (ready.get()) applyVoice();
    }

    private void applyVoice() {
        try {
            if (voiceName != null && tts.getVoices() != null) {
                for (Voice v : tts.getVoices()) {
                    if (voiceName.equals(v.getName())) {
                        tts.setVoice(v);
                        return;
                    }
                }
            }
            tts.setLanguage(Locale.getDefault());
        } catch (Exception ignored) {
            // A device without a matching voice keeps its engine default.
        }
    }

    /** Speaks one utterance (flushing anything in flight). onDone(index) fires on completion. */
    void speak(int index, String text) {
        if (!ready.get()) {
            pendingSpeak = () -> speak(index, text);
            return;
        }
        currentIndex = index;
        tts.speak(text == null || text.isEmpty() ? " " : text, TextToSpeech.QUEUE_FLUSH, null, "utt-" + seq.incrementAndGet());
    }

    void stop() {
        pendingSpeak = null;
        currentIndex = -1;
        if (ready.get()) tts.stop();
    }

    void shutdown() {
        if (tts != null) {
            try {
                tts.shutdown();
            } catch (Exception ignored) { }
            tts = null;
        }
        ready.set(false);
    }
}
