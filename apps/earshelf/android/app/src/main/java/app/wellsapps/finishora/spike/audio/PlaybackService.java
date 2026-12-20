package app.wellsapps.finishora.spike.audio;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioFocusRequest;
import android.graphics.Bitmap;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.OptIn;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.SilenceMediaSource;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaStyleNotificationHelper;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * ONE Media3 MediaSessionService owning BOTH voice paths (docs/android-spike/
 * MEDIA3-DESIGN.md): server audio chunks through ExoPlayer (AUDIO) and device
 * TextToSpeech mirrored onto a silence timeline (SPEECH), so there is exactly
 * one lock-screen card, one notification and one audio-focus owner.
 *
 * Foreground-service contract: the service is started in the foreground ONLY
 * by playback commands (play, or skipTo while playing). Configuration commands
 * (loadDocument, setChunks, setRate, setVoice, activate) never start it; if
 * the service does not exist yet they are queued and applied, in order, when a
 * later play command creates it.
 *
 * Silence-mirror resilience: the mirror is an in-memory SilenceMediaSource
 * (no cache file to stage, so staging cannot fail). If the mirror player
 * still errors, speech continues and this service posts its own foreground
 * media notification (same id/channel Media3 uses) so the card persists.
 */
@OptIn(markerClass = UnstableApi.class)
public final class PlaybackService extends MediaSessionService {

    public interface EventSink {
        void onEvent(String type, int index, long positionMs, String message);
    }

    private enum Mode { NONE, AUDIO, SPEECH }

    // Same id/channel as Media3's DefaultMediaNotificationProvider, so the
    // fallback notification and the session notification replace each other.
    private static final int NOTIFICATION_ID = 1001;
    private static final String CHANNEL_ID = "finishora_playback_v2";
    private static final long MIRROR_DURATION_US = 600_000_000L; // 600 s loop

    private static volatile PlaybackService instance;
    private static volatile EventSink sink;
    private static final List<Consumer<PlaybackService>> PENDING = new ArrayList<>();

    public static void setEventSink(EventSink eventSink) {
        sink = eventSink;
    }

    /**
     * Deliver a command. Only {@code startForeground=true} (playback commands)
     * may create/start the foreground service; other commands queue silently
     * until the service exists.
     */
    public static void submit(Context context, Consumer<PlaybackService> command, boolean startForeground) {
        PlaybackService service = instance;
        if (service != null) {
            service.mainHandler.post(() -> command.accept(service));
            return;
        }
        synchronized (PENDING) {
            PENDING.add(command);
        }
        if (startForeground) {
            Intent intent = new Intent(context, PlaybackService.class);
            ContextCompat.startForegroundService(context, intent);
        }
    }

    public static boolean isRunning() {
        return instance != null;
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final QueueModel queue = new QueueModel();

    private ExoPlayer player;
    private MediaSession session;
    private NativeSpeech speech;
    private PowerManager.WakeLock wakeLock;

    private Mode mode = Mode.NONE;
    private boolean playingDesired = false;
    private boolean mirrorFallback = false;
    private boolean mirrorActive = false;
    public static final String ACTION_TOGGLE = "app.wellsapps.finishora.spike.TOGGLE";
    public static final String ACTION_STOP = "app.wellsapps.finishora.spike.STOP";
    public static final String ACTION_PREVIOUS = "app.wellsapps.finishora.spike.PREVIOUS";
    public static final String ACTION_NEXT = "app.wellsapps.finishora.spike.NEXT";
    private long mirrorSuppressedUntil = 0;
    private float rate = 1f;
    private String title = "";
    private String author = "";
    private long speechStartedAtMs = 0;
    // Lock-screen artwork: the book's typographic shelf cover, redrawn
    // natively (CoverArt) from the palette the web layer passes on
    // loadDocument. artworkData is the primary channel; the cache-file
    // artworkUri covers OEM cards that prefer a URI, and the bitmap is
    // the fallback notification's large icon.
    private int coverBgColor = 0xFF3A444D;
    private Bitmap artworkBitmap;
    private byte[] artworkPng;
    private Uri artworkUri;
    // Estimated speech timeline for the seekbar (QueueModel model: 160 wpm
    // / rate + pauses). The web layer hands its total over on load; native
    // recomputes the identical model when the rate changes.
    private long estimatedDurationFromWebMs = 0;
    private float rateAtLoad = 1f;
    private long speechAnchorPositionMs = 0;
    private long speechAnchorAtMs = 0;
    private int speechAnchorIndex = 0;
    private volatile long speechPositionFloorMs = 0;
    private int speechSeq = 0;
    private String currentSpeechId = "";
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;

    /**
     * Session-facing player: what the lock-screen card sees.
     *
     * AUDIO mode passes the real chunk position/duration/seek through
     * untouched. SPEECH mode has no TTS timeline and the silence mirror
     * loops, so the card instead gets a stable estimated timeline
     * (QueueModel: words at 160 wpm / rate + pauses, cumulative per
     * utterance): duration is the whole-document estimate, position is
     * monotonic and capped at the current utterance's estimated end, and
     * scrubbing maps back to the utterance at that estimate and speaks
     * from there. Previous/next-book are advertised in both modes so the
     * card always lays out previous–pause–next; the press is emitted to
     * the web layer, which owns the listening queue and decides whether
     * it means the next book or the next section.
     */
    private final class SessionPlayer extends ForwardingPlayer {
        SessionPlayer(Player delegate) { super(delegate); }

        @Override public long getDuration() {
            if (mode != Mode.SPEECH) return super.getDuration();
            long duration = estimatedDurationMs();
            return duration > 0 ? duration : C.TIME_UNSET;
        }

        @Override public long getCurrentPosition() {
            return mode == Mode.SPEECH ? speechPositionMs() : super.getCurrentPosition();
        }

        @Override public long getBufferedPosition() {
            return mode == Mode.SPEECH ? getDuration() : super.getBufferedPosition();
        }

        @Override public boolean isCurrentMediaItemSeekable() {
            return mode == Mode.SPEECH ? queue.length() > 0
                    : super.isCurrentMediaItemSeekable();
        }

        @Override public boolean hasNextMediaItem() {
            return queue.length() > 0;
        }

        @Override public boolean hasPreviousMediaItem() {
            return queue.length() > 0;
        }

        @Override public int getNextMediaItemIndex() {
            return queue.length() > 0 ? getCurrentMediaItemIndex() + 1 : C.INDEX_UNSET;
        }

        @Override public int getPreviousMediaItemIndex() {
            // Never INDEX_UNSET while a book is loaded: some card renderers
            // hide the previous button on that alone, and previous-book is
            // always meaningful (queue, or restart this section).
            return queue.length() > 0 ? Math.max(0, getCurrentMediaItemIndex() - 1)
                    : C.INDEX_UNSET;
        }

        @Override public Player.Commands getAvailableCommands() {
            Player.Commands.Builder commands = super.getAvailableCommands().buildUpon();
            if (queue.length() > 0) {
                commands.add(Player.COMMAND_SEEK_TO_NEXT)
                        .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                        .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                        .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
            }
            if (mode == Mode.SPEECH) {
                // Scrub the estimated timeline; no +/-15 s buttons, they
                // would displace previous/pause/next on the card.
                commands.add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
                        .remove(Player.COMMAND_SEEK_FORWARD)
                        .remove(Player.COMMAND_SEEK_BACK);
            }
            return commands.build();
        }

        @Override public void seekTo(long positionMs) {
            if (mode == Mode.SPEECH) seekSpeechTo(positionMs);
            else super.seekTo(positionMs);
        }

        @Override public void seekTo(int mediaItemIndex, long positionMs) {
            if (mode == Mode.SPEECH) seekSpeechTo(positionMs);
            else super.seekTo(mediaItemIndex, positionMs);
        }

        @Override public void seekForward() {
            if (mode == Mode.SPEECH) seekSpeechTo(speechPositionMs() + 30_000);
            else super.seekForward();
        }

        @Override public void seekBack() {
            if (mode == Mode.SPEECH) seekSpeechTo(speechPositionMs() - 15_000);
            else super.seekBack();
        }

        @Override public void seekToNext() {
            emit("queueNext", queue.index(), speechPositionMs(), null);
        }

        @Override public void seekToNextMediaItem() {
            seekToNext();
        }

        @Override public void seekToPrevious() {
            emit("queuePrevious", queue.index(), speechPositionMs(), null);
        }

        @Override public void seekToPreviousMediaItem() {
            seekToPrevious();
        }
    }

    private long estimatedDurationMs() {
        if (queue.length() == 0) return 0;
        if (estimatedDurationFromWebMs > 0 && Math.abs(rate - rateAtLoad) < 0.001f) {
            return estimatedDurationFromWebMs;
        }
        return queue.estimatedDurationMs(rate);
    }

    /**
     * Estimated position: anchor (utterance start) + real elapsed, capped
     * at that utterance's estimated end so a slow TTS voice pauses the bar
     * at the boundary instead of running into the next sentence, and held
     * monotonic by the floor so a pause/resume replaying the sentence (or
     * a fast voice) never swings the bar backwards. Only an explicit move
     * (load, skip, scrub, rate rescale) resets the floor.
     */
    private long speechPositionMs() {
        long duration = estimatedDurationMs();
        if (duration <= 0) return 0;
        long computed = speechAnchorPositionMs;
        if (speechAnchorAtMs > 0) {
            computed += Math.max(0, System.currentTimeMillis() - speechAnchorAtMs);
        }
        long utteranceEnd = queue.estimatedStartMs(
                Math.min(speechAnchorIndex + 1, queue.length()), rate);
        if (utteranceEnd > speechAnchorPositionMs) computed = Math.min(computed, utteranceEnd);
        long position = Math.min(duration, Math.max(speechPositionFloorMs, computed));
        speechPositionFloorMs = position;
        return position;
    }

    private void freezeSpeechPosition() {
        speechAnchorPositionMs = speechPositionMs();
        speechAnchorAtMs = 0;
    }

    private void resetSpeechPosition(int index) {
        speechAnchorIndex = index;
        speechAnchorPositionMs = queue.estimatedStartMs(index, rate);
        speechPositionFloorMs = speechAnchorPositionMs;
        speechAnchorAtMs = playingDesired && mode == Mode.SPEECH
                ? System.currentTimeMillis() : 0;
    }

    /** Lock-screen scrub in SPEECH mode: speak from the utterance there. */
    private void seekSpeechTo(long positionMs) {
        if (queue.length() == 0) return;
        int index = queue.utteranceAtEstimatedPosition(positionMs, rate);
        queue.setIndex(index);
        resetSpeechPosition(index);
        if (playingDesired) {
            playFrom(index);
        } else {
            emit("utterance", index, 0, null);
            refreshNotification();
        }
    }

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            tick();
            mainHandler.postDelayed(this, 500);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (power != null) {
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "finishora:playback");
            wakeLock.setReferenceCounted(false);
        }

        player = new ExoPlayer.Builder(this)
                .setAudioAttributes(
                        new AudioAttributes.Builder()
                                .setUsage(C.USAGE_MEDIA)
                                .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                                .build(),
                        true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_LOCAL)
                .build();
        player.addListener(playerListener);

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        MediaSession.Builder sessionBuilder = new MediaSession.Builder(this, new SessionPlayer(player))
                .setId("finishora-spike");
        if (launch != null) {
            sessionBuilder.setSessionActivity(PendingIntent.getActivity(
                    this, 0, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        session = sessionBuilder.build();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Playback", NotificationManager.IMPORTANCE_LOW);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        setMediaNotificationProvider(new DefaultMediaNotificationProvider.Builder(this)
                .setNotificationId(NOTIFICATION_ID).setChannelId(CHANNEL_ID).build());
        addSession(session);

        speech = new NativeSpeech(this, new NativeSpeech.Listener() {
            @Override
            public void onUtteranceDone(String utteranceId) {
                mainHandler.post(() -> onSpeechDone(utteranceId));
            }

            @Override
            public void onUtteranceError(String utteranceId, String message) {
                mainHandler.post(() -> {
                    if (mode != Mode.SPEECH) return;
                    if (!utteranceId.isEmpty() && !utteranceId.equals(currentSpeechId)) return;
                    playingDesired = false;
                    releaseWakeLock();
                    emit("error", queue.index(), 0, message);
                });
            }
        });

        List<Consumer<PlaybackService>> queued;
        synchronized (PENDING) {
            queued = new ArrayList<>(PENDING);
            PENDING.clear();
        }
        for (Consumer<PlaybackService> command : queued) command.accept(this);
        mainHandler.post(ticker);
    }

    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Started via startForegroundService by a play command: satisfy the
        // foreground contract immediately; Media3 replaces this notification
        // with the session card as playback state settles.
        if (intent != null && ACTION_TOGGLE.equals(intent.getAction())) {
            if (playingDesired) pause(); else playFrom(queue.index());
            return START_STICKY;
        }
        if (intent != null && ACTION_PREVIOUS.equals(intent.getAction())) {
            emit("queuePrevious", queue.index(), speechPositionMs(), null);
            return START_STICKY;
        }
        if (intent != null && ACTION_NEXT.equals(intent.getAction())) {
            emit("queueNext", queue.index(), speechPositionMs(), null);
            return START_STICKY;
        }
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopAll(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
            return START_NOT_STICKY;
        }
        startForegroundCompat(buildFallbackNotification(true));
        return super.onStartCommand(intent, flags, startId);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return super.onBind(intent);
    }

    @Override
    public void onUpdateNotification(MediaSession mediaSession, boolean startInForegroundRequired) {
        if (mirrorFallback && mode == Mode.SPEECH && playingDesired) {
            // The mirror failed but speech is playing: keep OUR foreground
            // notification up instead of letting Media3 cancel it for an
            // idle/errored player. The card persists for the whole listen.
            startForegroundCompat(buildFallbackNotification(true));
            return;
        }
        super.onUpdateNotification(mediaSession, startInForegroundRequired);
    }

    public void refreshNotification() {
        if (session != null) onUpdateNotification(session, playingDesired);
    }
    public static void refreshIfRunning() {
        PlaybackService s = instance;
        if (s != null) s.mainHandler.post(s::refreshNotification);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (!playingDesired) stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(ticker);
        releaseWakeLock();
        abandonFallbackFocus();
        if (speech != null) speech.shutdown();
        if (session != null) {
            removeSession(session);
            session.release();
        }
        if (player != null) player.release();
        if (instance == this) instance = null;
        super.onDestroy();
    }

    // ---- commands (called on the main thread via submit) -------------------

    public void loadDocument(String documentTitle, String documentAuthor,
                             List<QueueModel.Utterance> utterances, int startIndex,
                             String coverBg, String coverInk, String coverArt,
                             long coverSeed, long estimatedDurationMs) {
        stopInternal(false);
        title = documentTitle == null ? "" : documentTitle;
        author = documentAuthor == null ? "" : documentAuthor;
        queue.load(utterances);
        queue.setIndex(startIndex);
        estimatedDurationFromWebMs = Math.max(0, estimatedDurationMs);
        rateAtLoad = rate;
        coverBgColor = CoverArt.parseColor(coverBg, 0xFF3A444D);
        renderCover(coverBg, coverInk, coverArt, coverSeed);
        resetSpeechPosition(queue.index());
        emit("state", queue.index(), 0, "loaded");
    }

    /** Redraw the shelf cover as media artwork; failure leaves text-only metadata. */
    private void renderCover(String coverBg, String coverInk, String coverArt, long coverSeed) {
        artworkBitmap = null;
        artworkPng = null;
        artworkUri = null;
        try {
            artworkBitmap = CoverArt.render(title, author, coverBg, coverInk, coverArt, coverSeed);
            artworkPng = CoverArt.toPng(artworkBitmap);
            File file = new File(getCacheDir(), "finishora-cover.png");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(artworkPng);
            }
            artworkUri = Uri.fromFile(file);
        } catch (RuntimeException | java.io.IOException e) {
            // Artwork is decoration: a render/write failure must never
            // block playback, the card just falls back to title/author.
            artworkUri = null;
        }
    }

    public void setChunks(List<QueueModel.Chunk> chunks) {
        queue.setChunks(chunks);
    }

    public void playFrom(int index) {
        if (queue.length() == 0) return;
        queue.setIndex(index);
        // A move while paused re-anchors the seekbar; a plain resume of the
        // same utterance keeps the monotonic floor.
        if (index != speechAnchorIndex) resetSpeechPosition(index);
        playingDesired = true;
        QueueModel.Chunk chunk = queue.chunkCovering(queue.index());
        if (chunk != null) playAudio(chunk, queue.index());
        else speakCurrent();
    }

    public void pause() {
        if (!playingDesired && mode == Mode.NONE) return;
        playingDesired = false;
        freezeSpeechPosition();
        if (speech != null) speech.stop();
        if (player != null) player.pause();
        releaseWakeLock();
        abandonFallbackFocus();
        emit("state", queue.index(), currentPositionMs(), "paused");
    }

    public void stopAll() {
        stopInternal(true);
        emit("state", queue.index(), 0, "stopped");
    }

    public void skipTo(int index) {
        queue.setIndex(index);
        resetSpeechPosition(queue.index());
        if (playingDesired) playFrom(queue.index());
        else emit("utterance", queue.index(), 0, null);
    }

    public void setRate(float nextRate) {
        long oldDuration = estimatedDurationMs();
        rate = Math.max(0.5f, Math.min(3f, nextRate));
        long newDuration = estimatedDurationMs();
        if (oldDuration > 0 && newDuration > 0 && newDuration != oldDuration) {
            // Keep the bar at the same fraction of the book across the
            // estimate rescale instead of jumping or sticking.
            double scale = (double) newDuration / oldDuration;
            speechAnchorPositionMs = Math.round(speechAnchorPositionMs * scale);
            speechPositionFloorMs = Math.round(speechPositionFloorMs * scale);
        }
        if (player != null) player.setPlaybackParameters(new PlaybackParameters(rate));
        if (speech != null) speech.setRate(rate);
        // Apply immediately to the sentence being spoken, like the web voice.
        if (mode == Mode.SPEECH && playingDesired) speakCurrent();
    }

    public void setVoice(String voiceName) {
        if (speech != null) speech.setVoice(voiceName);
    }

    public String describeVoices() {
        return speech == null ? "tts-unavailable" : speech.describeVoices();
    }

    public String stateJson() {
        return "{\"status\":\"" + (playingDesired ? "playing" : mode == Mode.NONE ? "idle" : "paused")
                + "\",\"index\":" + queue.index()
                + ",\"length\":" + queue.length()
                + ",\"playing\":" + playingDesired + "}";
    }

    // ---- playback internals -------------------------------------------------

    private void playAudio(QueueModel.Chunk chunk, int index) {
        mode = Mode.AUDIO;
        mirrorFallback = false;
        mirrorActive = false;
        if (speech != null) speech.stop();
        releaseWakeLock(); // ExoPlayer wake mode owns the CPU on this path
        player.setRepeatMode(Player.REPEAT_MODE_OFF);
        player.setVolume(1f);
        player.setPlaybackParameters(new PlaybackParameters(rate));
        MediaItem item = new MediaItem.Builder()
                .setUri(chunk.uri)
                .setMediaId("chunk-" + chunk.firstIndex())
                .setMediaMetadata(metadata())
                .build();
        player.setMediaItem(item, chunk.startMsFor(index));
        player.prepare();
        player.play();
        emit("utterance", index, chunk.startMsFor(index), null);
        emit("state", index, chunk.startMsFor(index), "playing");
    }

    private void speakCurrent() {
        QueueModel.Utterance utterance = queue.current();
        if (utterance == null) {
            finishDocument();
            return;
        }
        mode = Mode.SPEECH;
        ensureMirror();
        acquireWakeLock();
        speechStartedAtMs = System.currentTimeMillis();
        speechAnchorIndex = queue.index();
        speechAnchorPositionMs = queue.estimatedStartMs(queue.index(), rate);
        speechAnchorAtMs = speechStartedAtMs;
        currentSpeechId = "utt-" + (++speechSeq) + "-" + queue.index();
        speech.setRate(rate);
        speech.speak(utterance.spoken, currentSpeechId);
        emit("utterance", queue.index(), 0, null);
        emit("state", queue.index(), 0, "playing");
    }

    /**
     * Mirror TTS state onto a silence timeline so the session card, audio
     * focus and becoming-noisy handling are real during speech. In-memory
     * source: nothing to stage, so staging failure is impossible; a player
     * error here flips to the fallback notification instead of killing speech.
     */
    private void ensureMirror() {
        if (mirrorFallback) {
            requestFallbackFocus();
            startForegroundCompat(buildFallbackNotification(true));
            return;
        }
        if (mirrorActive && player.getPlaybackState() != Player.STATE_IDLE
                && player.getPlaybackState() != Player.STATE_ENDED) {
            if (!player.getPlayWhenReady()) player.play();
            return;
        }
        try {
            mirrorSuppressedUntil = System.currentTimeMillis() + 300;
            player.setRepeatMode(Player.REPEAT_MODE_ONE);
            player.setVolume(0f);
            player.setMediaItem(new MediaItem.Builder()
                    .setMediaId("finishora-silence")
                    .setUri("data:audio/wav;base64,UklGRqQ+AABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YYA+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
                    .setMediaMetadata(metadata())
                    .build());
            player.prepare();
            player.play();
            mirrorActive = true;
        } catch (RuntimeException e) {
            onMirrorFailure();
        }
    }

    private void onMirrorFailure() {
        mirrorFallback = true;
        mirrorActive = false;
        requestFallbackFocus();
        startForegroundCompat(buildFallbackNotification(true));
    }

    private void onSpeechDone(String utteranceId) {
        if (!utteranceId.equals(currentSpeechId) || mode != Mode.SPEECH || !playingDesired) return;
        QueueModel.Utterance done = queue.current();
        long pauseMs = done == null ? 0 : Math.round(done.pauseAfterMs / rate);
        mainHandler.postDelayed(() -> {
            if (mode != Mode.SPEECH || !playingDesired) return;
            if (!queue.advance()) {
                finishDocument();
                return;
            }
            QueueModel.Chunk chunk = queue.chunkCovering(queue.index());
            if (chunk != null) playAudio(chunk, queue.index());
            else speakCurrent();
        }, pauseMs);
    }

    private void onChunkEnded() {
        QueueModel.Chunk chunk = queue.chunkCovering(queue.index());
        int next = chunk == null ? queue.index() + 1 : chunk.lastIndex() + 1;
        if (next >= queue.length()) {
            finishDocument();
            return;
        }
        queue.setIndex(next);
        QueueModel.Chunk nextChunk = queue.chunkCovering(next);
        if (nextChunk != null) {
            playAudio(nextChunk, next);
        } else {
            // Cached audio exhausted (D17): pause cleanly at the first missing
            // chunk and let the web layer fetch/resume. No voice switch here.
            playingDesired = false;
            player.pause();
            emit("gap", next, 0, null);
        }
    }

    private void finishDocument() {
        playingDesired = false;
        speechAnchorPositionMs = estimatedDurationMs();
        speechPositionFloorMs = speechAnchorPositionMs;
        speechAnchorAtMs = 0;
        mode = Mode.NONE;
        if (speech != null) speech.stop();
        if (player != null) player.pause();
        releaseWakeLock();
        abandonFallbackFocus();
        emit("ended", queue.index(), 0, null);
    }

    private void stopInternal(boolean clearQueue) {
        playingDesired = false;
        mode = Mode.NONE;
        mirrorFallback = false;
        mirrorActive = false;
        if (speech != null) speech.stop();
        if (player != null) {
            player.stop();
            player.clearMediaItems();
        }
        releaseWakeLock();
        abandonFallbackFocus();
        if (clearQueue) queue.clear();
    }

    private void tick() {
        if (!playingDesired) return;
        if (mode == Mode.AUDIO && player != null && player.isPlaying()) {
            long position = player.getCurrentPosition();
            QueueModel.Chunk chunk = queue.chunkCovering(queue.index());
            if (chunk != null) {
                int at = chunk.utteranceAt(position);
                if (at != queue.index() && chunk.covers(at)) {
                    queue.setIndex(at);
                    emit("utterance", at, position, null);
                }
            }
            emit("position", queue.index(), position, null);
        } else if (mode == Mode.SPEECH) {
            emit("position", queue.index(),
                    Math.max(0, System.currentTimeMillis() - speechStartedAtMs), null);
        }
    }

    private long currentPositionMs() {
        if (mode == Mode.AUDIO && player != null) return Math.max(0, player.getCurrentPosition());
        if (mode == Mode.SPEECH) return Math.max(0, System.currentTimeMillis() - speechStartedAtMs);
        return 0;
    }

    private MediaMetadata metadata() {
        MediaMetadata.Builder builder = new MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(author)
                .setAlbumTitle(title);
        if (artworkPng != null) {
            builder.setArtworkData(artworkPng, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
        }
        if (artworkUri != null) builder.setArtworkUri(artworkUri);
        return builder.build();
    }

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (System.currentTimeMillis() < mirrorSuppressedUntil) return;
            if (mode == Mode.SPEECH && !mirrorFallback) {
                // Lock-screen card / focus / noisy presses arrive here.
                if (!playWhenReady && playingDesired) pause();
                else if (playWhenReady && !playingDesired) playFrom(queue.index());
            } else if (mode == Mode.AUDIO) {
                if (!playWhenReady && playingDesired) {
                    playingDesired = false;
                    emit("state", queue.index(), currentPositionMs(), "paused");
                } else if (playWhenReady && !playingDesired) {
                    playingDesired = true;
                    emit("state", queue.index(), currentPositionMs(), "playing");
                }
            }
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_ENDED && mode == Mode.AUDIO && playingDesired) {
                onChunkEnded();
            }
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            if (mode == Mode.SPEECH) {
                // Mirror failure must never kill the voice: fall back to our
                // own persistent foreground notification and keep speaking.
                onMirrorFailure();
            } else if (mode == Mode.AUDIO) {
                playingDesired = false;
                emit("error", queue.index(), currentPositionMs(),
                        "Audio playback failed (" + error.getErrorCodeName() + ").");
            }
        }
    };

    // ---- fallback notification + focus (mirror-failure path) ----------------

    private Notification buildFallbackNotification(boolean playing) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(new NotificationChannel(
                    CHANNEL_ID, "Playback", NotificationManager.IMPORTANCE_LOW));
        }
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        // Same layout as the session card: cover top-left, the book's own
        // colour, previous–pause–next (stop stays as the expanded extra).
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(title.isEmpty() ? "Finishora" : title)
                .setContentText(author.isEmpty() ? (playing ? "Playing" : "Paused") : author)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setColor(coverBgColor)
                .setColorized(true)
                .addAction(android.R.drawable.ic_media_previous, "Previous book",
                        servicePendingIntent(ACTION_PREVIOUS, 3))
                .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        playing ? "Pause" : "Play", servicePendingIntent(ACTION_TOGGLE, 1))
                .addAction(android.R.drawable.ic_media_next, "Next book",
                        servicePendingIntent(ACTION_NEXT, 4))
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop",
                        servicePendingIntent(ACTION_STOP, 2));
        if (artworkBitmap != null) builder.setLargeIcon(artworkBitmap);
        if (session != null) {
            builder.setStyle(new MediaStyleNotificationHelper.MediaStyle(session)
                    .setShowActionsInCompactView(new int[] {0, 1, 2}));
        }
        if (launch != null) {
            builder.setContentIntent(PendingIntent.getActivity(
                    this, 0, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        return builder.build();
    }

    private PendingIntent servicePendingIntent(String action, int code) {
        Intent intent = new Intent(this, PlaybackService.class).setAction(action);
        return PendingIntent.getService(this, code, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void startForegroundCompat(Notification notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (RuntimeException ignored) {
            // Foreground start can be denied from some background states; the
            // session notification path remains and playback continues.
        }
    }

    private void requestFallbackFocus() {
        if (audioManager == null || focusRequest != null) return;
        focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new android.media.AudioAttributes.Builder()
                        .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                        .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build())
                .setOnAudioFocusChangeListener(change -> {
                    if (change == AudioManager.AUDIOFOCUS_LOSS
                            || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                        mainHandler.post(this::pause);
                    }
                })
                .build();
        audioManager.requestAudioFocus(focusRequest);
    }

    private void abandonFallbackFocus() {
        if (audioManager != null && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
            focusRequest = null;
        }
    }

    private void acquireWakeLock() {
        if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire(4 * 60 * 60 * 1000L);
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }

    private void emit(String type, int index, long positionMs, String message) {
        EventSink current = sink;
        if (current != null) current.onEvent(type, index, positionMs, message);
    }
}
