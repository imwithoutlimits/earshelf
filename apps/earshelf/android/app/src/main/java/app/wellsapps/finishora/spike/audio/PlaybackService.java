package app.wellsapps.finishora.spike.audio;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

/**
 * The unified media session (spike work item 3): ONE MediaSessionService, ONE
 * MediaSession player, hosting BOTH voice paths.
 *
 * AUDIO path - server audio chunks (https CDN URLs, or IndexedDB copies staged into
 * the cache by the plugin) played by the session player itself; utterance boundaries
 * come from the chunk's item timestamps, and when the chunk ends the next covered
 * chunk plays or a "gap" is reported so the web layer can fetch more.
 *
 * SPEECH path - Android TextToSpeech drives the words. There is no real Media3
 * timeline to attach, so the session player instead loops a generated zero-volume
 * silence file and mirrors the TTS state onto it (playWhenReady = TTS speaking).
 * That keeps ONE lock-screen card, ONE notification and ONE audio-focus owner across
 * both paths, which is the whole point of the spike. Known simplifications are
 * listed in docs/android-spike/MEDIA3-DESIGN.md.
 */
public class PlaybackService extends MediaSessionService {

    /** Events pushed to the WebView. Always called on the main thread. */
    public interface EventSink {
        void emit(String type, int index, long positionMs, String message);
    }

    /** Snapshot for synchronous getState() calls from the plugin (no cross-thread round trip). */
    public static final class Snapshot {
        public final String status;
        public final int index;
        public final int length;
        public final boolean playing;

        Snapshot(String status, int index, int length, boolean playing) {
            this.status = status;
            this.index = index;
            this.length = length;
            this.playing = playing;
        }
    }

    private static final long TICK_MS = 500;
    private static final int SILENCE_SAMPLE_RATE = 8000;
    private static final int SILENCE_SECONDS = 600;

    private static volatile PlaybackService active;
    private static volatile EventSink eventSink;
    private static volatile Snapshot snapshot = new Snapshot("idle", 0, 0, false);
    private static final Object pendingLock = new Object();
    private static final List<Runnable> pending = new ArrayList<>();

    /** Runs a command on the service's main thread, starting the service first if needed. */
    public static void submit(Context context, Runnable command) {
        PlaybackService running = active;
        if (running != null) {
            running.post(command);
            return;
        }
        synchronized (pendingLock) {
            pending.add(command);
        }
        context.startForegroundService(new Intent(context, PlaybackService.class));
    }

    public static void setEventSink(@Nullable EventSink sink) { eventSink = sink; }

    public static Snapshot currentSnapshot() { return snapshot; }

    @Nullable
    static PlaybackService instance() { return active; }

    private final Handler main = new Handler(Looper.getMainLooper());
    private FinishoraPlayer chunkPlayer;
    private MediaSession session;
    private NativeSpeech speech;
    private final QueueModel queue = new QueueModel();
    private final List<NativeChunk> chunks = new ArrayList<>();
    private String documentId = "";
    private String title = "";
    private String author = "";
    private double rate = 1;
    private String voiceName = null;
    private boolean loaded = false;
    private boolean started = false;
    private boolean speaking = false;
    private long utteranceStartedAt = 0;
    private Mode mode = Mode.SPEECH;
    private long mirrorSuppressedUntil = 0;
    private Runnable advanceRunnable = null;
    private File silenceFile = null;

    private enum Mode { SPEECH, AUDIO }

    @Override
    public void onCreate() {
        super.onCreate();
        active = this;
        chunkPlayer = new FinishoraPlayer(this, playerListener);
        session = new MediaSession.Builder(this, chunkPlayer.player()).build();
        speech = new NativeSpeech(this, speechListener);
        List<Runnable> ready;
        synchronized (pendingLock) {
            ready = new ArrayList<>(pending);
            pending.clear();
        }
        for (Runnable r : ready) post(r);
        main.postDelayed(ticker, TICK_MS);
    }

    @Override
    public void onDestroy() {
        main.removeCallbacks(ticker);
        if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
        if (speech != null) speech.shutdown();
        if (session != null) {
            session.release();
            session = null;
        }
        if (chunkPlayer != null) chunkPlayer.release();
        active = null;
        loaded = false;
        started = false;
        snapshot = new Snapshot("idle", 0, 0, false);
        super.onDestroy();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    private void post(Runnable r) { main.post(r); }

    // ---- listeners -------------------------------------------------------------

    private final FinishoraPlayer.Listener playerListener = new FinishoraPlayer.Listener() {
        @Override
        public void onChunkEnded() {
            if (mode != Mode.AUDIO || !started) return;
            NativeChunk c = chunkFor(queue.index());
            if (c == null) return;
            int next = c.lastIndex + 1;
            if (next >= queue.length()) {
                finishDocument();
                return;
            }
            if (chunkFor(next) != null) playAudioFrom(next);
            else emit("gap", next, 0, null); // the web layer fetches it and calls play again
        }

        @Override
        public void onError(String message) {
            emit("error", queue.index(), 0, message);
        }

        @Override
        public void onPlayingChanged(boolean playing) {
            if (mode != Mode.AUDIO || !started) return;
            updateSnapshot(playing ? "playing" : "paused");
            emit("state", queue.index(), 0, playing ? "playing" : "paused");
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            // Notification and lock-screen presses (and audio-focus loss) arrive as
            // playWhenReady changes; translate them onto the device-voice path.
            // Programmatic mirror changes are suppressed for a short window because
            // media3 posts player listeners asynchronously.
            if (mode != Mode.SPEECH || !started || SystemClock.elapsedRealtime() < mirrorSuppressedUntil) return;
            if (reason != Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST
                    && reason != Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS
                    && reason != Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY) return;
            if (playWhenReady && !speaking) speakFrom(queue.index());
            else if (!playWhenReady && speaking) pausePlayback();
        }
    };

    private final NativeSpeech.Listener speechListener = new NativeSpeech.Listener() {
        @Override
        public void onDone(int index) {
            if (mode != Mode.SPEECH || !started) return;
            speaking = false;
            long pauseMs = 0;
            if (index >= 0 && index < queue.length()) {
                pauseMs = (long) (queue.items().get(index).pauseAfterMs / Math.max(0.25, rate));
            }
            if (index + 1 >= queue.length()) {
                finishDocument();
                return;
            }
            if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
            advanceRunnable = () -> {
                if (mode == Mode.SPEECH && !speaking) speakFrom(index + 1);
            };
            main.postDelayed(advanceRunnable, Math.max(60, pauseMs));
        }

        @Override
        public void onError(String message) {
            emit("error", queue.index(), 0, message);
        }
    };

    // ---- commands (all arrive on the main thread via post) ----------------------

    void loadDocument(String docId, String docTitle, String docAuthor, List<QueueModel.Item> items) {
        stopAllInternal();
        documentId = docId == null ? "" : docId;
        title = docTitle == null ? "" : docTitle;
        author = docAuthor == null ? "" : docAuthor;
        queue.load(items, 0);
        loaded = true;
        started = false;
        mode = Mode.SPEECH;
        enterSpeechMirror(false); // the session card shows the paused document at once
        updateSnapshot("paused");
        emit("state", 0, 0, "loaded");
    }

    void setChunks(List<NativeChunk> list) {
        chunks.clear();
        if (list != null) chunks.addAll(list);
        chunks.sort(Comparator.comparingInt(c -> c.firstIndex));
    }

    void playFrom(Integer from) {
        if (!loaded || queue.isEmpty()) return;
        int index = from == null ? queue.index() : from;
        queue.setIndex(index);
        started = true;
        if (chunkFor(index) != null) playAudioFrom(index);
        else playSpeechFrom(index);
        updateSnapshot("playing");
    }

    void pausePlayback() {
        if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
        speaking = false;
        if (speech != null) speech.stop();
        suppressMirror();
        if (chunkPlayer != null) chunkPlayer.pause();
        updateSnapshot("paused");
        emit("state", queue.index(), 0, "paused");
    }

    void stopAll() {
        stopAllInternal();
        emit("state", 0, 0, "stopped");
    }

    void setRate(double r) {
        rate = r;
        if (chunkPlayer != null) chunkPlayer.setRate((float) r);
        if (speech != null) speech.setRate(r);
        // The device voice applies a new speed to the current sentence right away, like the web voice.
        if (started && mode == Mode.SPEECH && speaking) {
            speech.stop();
            speakFrom(queue.index());
        }
    }

    void setVoice(String name) {
        voiceName = name;
        if (speech != null) speech.setVoice(name);
    }

    void seekSeconds(double seconds) {
        int target = queue.seekSeconds(seconds, rate);
        if (started) playFrom(target);
        else {
            queue.setIndex(target);
            emit("utterance", target, 0, null);
        }
    }

    void skipTo(int index) {
        if (started) playFrom(index);
        else {
            queue.setIndex(index);
            emit("utterance", index, 0, null);
        }
    }

    // ---- internals -------------------------------------------------------------

    private void playAudioFrom(int index) {
        NativeChunk c = chunkFor(index);
        if (c == null) {
            playSpeechFrom(index);
            return;
        }
        mode = Mode.AUDIO;
        speaking = false;
        if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
        suppressMirror();
        long startMs = startMsFor(c, index);
        MediaItem item = MediaItem.fromUri(c.localPath != null ? Uri.fromFile(new File(c.localPath)) : Uri.parse(c.url))
                .buildUpon()
                .setMediaId(documentId + ":" + c.firstIndex)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).setArtist(author).build())
                .build();
        if (chunkPlayer != null) chunkPlayer.playMediaItem(item, startMs);
        queue.setIndex(index);
        emit("utterance", index, startMs, null);
    }

    private void playSpeechFrom(int index) {
        mode = Mode.SPEECH;
        speaking = false;
        if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
        if (chunkPlayer != null) chunkPlayer.pause();
        enterSpeechMirror(true);
        speakFrom(index);
    }

    private void speakFrom(int index) {
        if (!loaded) return;
        if (index >= queue.length()) {
            finishDocument();
            return;
        }
        queue.setIndex(index);
        speaking = true;
        utteranceStartedAt = SystemClock.elapsedRealtime();
        if (speech != null) {
            speech.setRate(rate);
            speech.setVoice(voiceName);
            QueueModel.Item u = queue.current();
            speech.speak(index, u == null ? "" : u.spoken);
        }
        updateSnapshot("playing");
        emit("utterance", index, 0, null);
    }

    private void finishDocument() {
        speaking = false;
        started = false;
        if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
        if (speech != null) speech.stop();
        suppressMirror();
        if (chunkPlayer != null) chunkPlayer.pause();
        snapshot = new Snapshot("idle", queue.index(), queue.length(), false);
        emit("ended", queue.index(), 0, null);
    }

    private void stopAllInternal() {
        if (advanceRunnable != null) main.removeCallbacks(advanceRunnable);
        speaking = false;
        started = false;
        loaded = false;
        if (speech != null) speech.stop();
        if (chunkPlayer != null) {
            suppressMirror();
            chunkPlayer.pause();
            chunkPlayer.clearItems();
        }
        chunks.clear();
        snapshot = new Snapshot("idle", 0, 0, false);
    }

    /** Paused or playing zero-volume silence, so the session card exists in SPEECH mode too. */
    private void enterSpeechMirror(boolean play) {
        if (chunkPlayer == null) return;
        suppressMirror();
        File silence = silenceFile();
        if (silence == null) return; // a device that cannot stage the mirror still plays the voice
        MediaItem item = MediaItem.fromUri(Uri.fromFile(silence))
                .buildUpon()
                .setMediaId(documentId + ":mirror")
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).setArtist(author).build())
                .build();
        if (play) {
            chunkPlayer.playSilenceMirror(item);
        } else {
            chunkPlayer.player().setRepeatMode(Player.REPEAT_MODE_ONE);
            chunkPlayer.player().setVolume(0f);
            chunkPlayer.player().setMediaItem(item);
            chunkPlayer.player().prepare();
            chunkPlayer.player().pause();
        }
    }

    private void suppressMirror() {
        mirrorSuppressedUntil = SystemClock.elapsedRealtime() + 300;
    }

    @Nullable
    private NativeChunk chunkFor(int index) {
        for (NativeChunk c : chunks) {
            if (index >= c.firstIndex && index <= c.lastIndex) return c;
        }
        return null;
    }

    private static long startMsFor(NativeChunk c, int utteranceIndex) {
        long best = 0;
        for (NativeChunk.ItemRef it : c.items) {
            if (it.index <= utteranceIndex) best = it.startMs;
            else break;
        }
        return best;
    }

    private static int utteranceAt(@Nullable NativeChunk c, long positionMs) {
        if (c == null || c.items.isEmpty()) return 0;
        int idx = c.firstIndex;
        for (NativeChunk.ItemRef it : c.items) {
            if (it.startMs <= positionMs) idx = it.index;
            else break;
        }
        return idx;
    }

    private void updateSnapshot(String status) {
        snapshot = new Snapshot(status, queue.index(), queue.length(),
                "playing".equals(status) || "loading".equals(status));
    }

    private void emit(String type, int index, long positionMs, String message) {
        EventSink sink = eventSink;
        if (sink == null) return;
        main.post(() -> sink.emit(type, index, positionMs, message));
    }

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            tick();
            main.postDelayed(this, TICK_MS);
        }
    };

    private void tick() {
        if (!loaded || !started) return;
        if (mode == Mode.AUDIO) {
            if (chunkPlayer == null || !chunkPlayer.isPlaying()) return;
            NativeChunk c = chunkFor(queue.index());
            long pos = chunkPlayer.positionMs();
            int idx = utteranceAt(c, pos);
            if (idx != queue.index()) {
                queue.setIndex(idx);
                updateSnapshot("playing");
                emit("utterance", idx, pos, null);
            } else {
                emit("position", idx, pos, null);
            }
        } else if (speaking) {
            // Estimated position inside the current utterance (the device voice exposes no timeline).
            long elapsed = SystemClock.elapsedRealtime() - utteranceStartedAt;
            emit("position", queue.index(), elapsed, null);
        }
    }

    /** A generated zero-volume WAV so the session player has something "playing" behind the device voice. */
    @Nullable
    private File silenceFile() {
        if (silenceFile != null && silenceFile.exists()) return silenceFile;
        int dataBytes = SILENCE_SAMPLE_RATE * SILENCE_SECONDS; // 8-bit mono
        File f = new File(getCacheDir(), "spike-silence.wav");
        try (OutputStream out = new FileOutputStream(f)) {
            out.write(wavHeader(SILENCE_SAMPLE_RATE, 1, 8, dataBytes));
            byte[] block = new byte[65536];
            Arrays.fill(block, (byte) 128); // 8-bit PCM silence
            long written = 0;
            while (written < dataBytes) {
                int n = (int) Math.min(block.length, dataBytes - written);
                out.write(block, 0, n);
                written += n;
            }
        } catch (IOException e) {
            return null;
        }
        silenceFile = f;
        return f;
    }

    private static byte[] wavHeader(int sampleRate, int channels, int bits, int dataBytes) {
        int blockAlign = channels * bits / 8;
        int byteRate = sampleRate * blockAlign;
        ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        h.put("RIFF".getBytes());
        h.putInt(36 + dataBytes);
        h.put("WAVE".getBytes());
        h.put("fmt ".getBytes());
        h.putInt(16);
        h.putShort((short) 1);
        h.putShort((short) channels);
        h.putInt(sampleRate);
        h.putInt(byteRate);
        h.putShort((short) blockAlign);
        h.putShort((short) bits);
        h.put("data".getBytes());
        h.putInt(dataBytes);
        return h.array();
    }
}
