package app.wellsapps.wellgems.spike.audio;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioFocusRequest;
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
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaStyleNotificationHelper;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.function.Consumer;

/**
 * ONE Media3 MediaSessionService owning BOTH WellGems voice paths
 * (docs/android-spike-wellgems/MEDIA3-DESIGN.md): server-rendered natural-voice
 * parts through ExoPlayer (AUDIO) and device TextToSpeech mirrored onto a
 * silence timeline (SPEECH), so there is exactly one lock-screen card, one
 * notification and one audio-focus owner.
 *
 * One passage at a time. The web layer (apps/tapestry/src/native/nativePlayer.ts)
 * owns the passage queue — wells, repeat, shuffle, the quiet beat, the sleep
 * timer — and hands the session the current passage; the session reports
 * "ended" and the web layer decides what plays next.
 *
 * Foreground-service contract: the service is started in the foreground ONLY
 * by playback commands (play, or a seek while already playing). Configuration
 * commands (loadPassage, setParts, setRate, activate) never start it; if the
 * service does not exist yet they are queued and applied, in order, when a
 * later play command creates it.
 *
 * Silence-mirror resilience: the mirror is a tiny in-memory silent WAV looped
 * (no cache file to stage, so staging cannot fail). If the mirror player still
 * errors, speech continues and this service posts its own foreground media
 * notification (same id/channel Media3 uses) so the card persists.
 */
@OptIn(markerClass = UnstableApi.class)
public final class PlaybackService extends MediaSessionService {

    /** What the service reports to the WebView (WellGemsAudioPlugin → "playbackEvent"). */
    public static final class Event {
        public String type;
        public String state;
        public String engine;
        public int partIndex = -1;
        public long positionMs;
        public long durationMs;
        public long elapsedMs;
        public long totalMs;
        public int charPos = -1;
        public String message;
    }

    public interface EventSink {
        void onEvent(Event event);
    }

    private enum Mode { NONE, AUDIO, SPEECH }

    // Same id/channel as Media3's DefaultMediaNotificationProvider, so the
    // fallback notification and the session notification replace each other.
    private static final int NOTIFICATION_ID = 1001;
    private static final String CHANNEL_ID = "wellgems_playback_v1";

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
    private final PassageModel model = new PassageModel();

    private ExoPlayer player;
    private MediaSession session;
    private NativeSpeech speech;
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;

    private Mode mode = Mode.NONE;
    private boolean playingDesired = false;
    private boolean mirrorFallback = false;
    private boolean mirrorActive = false;
    private long mirrorSuppressedUntil = 0;
    private int currentPart = -1;
    /** Part index of the first item in the ExoPlayer playlist (-1 when no playlist). */
    private int playlistBase = -1;
    // Device-voice timeline: the seekbar is an estimate anchored at the last
    // word range the engine reported, capped at that word's estimated end so the
    // bar waits at each word for the voice instead of running ahead.
    private int speechStartChar = 0;
    private int speechAnchorChar = 0;
    private int speechRangeEnd = 0;
    private long speechAnchorMs = 0;
    private long speechAnchorAtMs = 0;
    private long speechFloorMs = 0;
    private int speechSeq = 0;
    private String currentSpeechId = "";
    private byte[] artworkPng;
    private Uri artworkUri;

    // ---- the session-facing player: what the lock-screen card sees ---------------

    /**
     * AUDIO mode passes the real part position/duration/seek through untouched.
     * SPEECH mode has no TTS timeline and the silence mirror loops, so the card
     * gets a stable estimate instead (PassageModel: words at 2.5 * rate per
     * second, anchored at the last word the engine reported). Next/previous are
     * always advertised while a passage is loaded; the press is emitted to the
     * web layer, which owns the passage queue.
     */
    private final class SessionPlayer extends ForwardingPlayer {
        SessionPlayer(Player delegate) { super(delegate); }

        @Override public long getDuration() {
            if (mode != Mode.SPEECH) return super.getDuration();
            long duration = model.estimatedDurationMs();
            return duration > 0 ? duration : C.TIME_UNSET;
        }

        @Override public long getCurrentPosition() {
            return mode == Mode.SPEECH ? speechPositionMs() : super.getCurrentPosition();
        }

        @Override public long getBufferedPosition() {
            return mode == Mode.SPEECH ? getDuration() : super.getBufferedPosition();
        }

        @Override public boolean isCurrentMediaItemSeekable() {
            return mode == Mode.SPEECH ? !model.isEmpty() : super.isCurrentMediaItemSeekable();
        }

        @Override public boolean hasNextMediaItem() { return !model.isEmpty(); }

        @Override public boolean hasPreviousMediaItem() { return !model.isEmpty(); }

        @Override public int getNextMediaItemIndex() {
            return !model.isEmpty() ? getCurrentMediaItemIndex() + 1 : C.INDEX_UNSET;
        }

        @Override public int getPreviousMediaItemIndex() {
            // Never INDEX_UNSET while a passage is loaded: some card renderers
            // hide the previous button on that alone, and previous-passage is
            // always meaningful (the web layer restarts or goes back).
            return !model.isEmpty() ? Math.max(0, getCurrentMediaItemIndex() - 1) : C.INDEX_UNSET;
        }

        @Override public Player.Commands getAvailableCommands() {
            Player.Commands.Builder commands = super.getAvailableCommands().buildUpon();
            if (!model.isEmpty()) {
                commands.add(Player.COMMAND_SEEK_TO_NEXT)
                        .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                        .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                        .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
            }
            if (mode == Mode.SPEECH) {
                // Scrub the estimated timeline; no +/-15 s buttons, they would
                // displace previous/pause/next on the card.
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
            emit(queueEvent("queueNext"));
        }

        @Override public void seekToNextMediaItem() { seekToNext(); }

        @Override public void seekToPrevious() {
            emit(queueEvent("queuePrevious"));
        }

        @Override public void seekToPreviousMediaItem() { seekToPrevious(); }
    }

    private Event queueEvent(String type) {
        Event e = new Event();
        e.type = type;
        e.engine = engineName();
        e.partIndex = currentPart;
        e.positionMs = currentPositionMs();
        e.charPos = mode == Mode.SPEECH ? speechAnchorChar : -1;
        return e;
    }

    private String engineName() {
        return mode == Mode.AUDIO ? "natural" : mode == Mode.SPEECH ? "device" : "";
    }

    private long estimatedDurationMs() {
        return model.estimatedDurationMs();
    }

    /**
     * Estimated device-voice position: anchor (last reported word) + real
     * elapsed, capped at that word's estimated end, and held monotonic by the
     * floor so a pause/resume replaying from the same word never swings the
     * bar backwards. Only an explicit move (load, seek, rate rescale) resets
     * the floor.
     */
    private long speechPositionMs() {
        long duration = estimatedDurationMs();
        if (duration <= 0) return 0;
        long computed = speechAnchorMs;
        if (speechAnchorAtMs > 0) {
            computed += Math.max(0, System.currentTimeMillis() - speechAnchorAtMs);
        }
        long wordEnd = model.estimatedMsAtChar(Math.max(speechRangeEnd, speechAnchorChar));
        if (wordEnd > speechAnchorMs) computed = Math.min(computed, wordEnd);
        long position = Math.min(duration, Math.max(speechFloorMs, computed));
        speechFloorMs = position;
        return position;
    }

    private void freezeSpeechPosition() {
        speechAnchorMs = speechPositionMs();
        speechAnchorAtMs = 0;
    }

    private void resetSpeechPosition(int charIndex) {
        speechAnchorChar = Math.max(0, Math.min(model.text().length(), charIndex));
        speechRangeEnd = speechAnchorChar;
        speechAnchorMs = model.estimatedMsAtChar(speechAnchorChar);
        speechFloorMs = speechAnchorMs;
        speechAnchorAtMs = playingDesired && mode == Mode.SPEECH ? System.currentTimeMillis() : 0;
    }

    /** Lock-screen scrub in SPEECH mode: read from the word at that estimate. */
    private void seekSpeechTo(long positionMs) {
        if (model.isEmpty()) return;
        int charIndex = model.charAtEstimatedMs(positionMs);
        seekChar(charIndex);
    }

    // ---- service lifecycle ---------------------------------------------------------

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            tick();
            mainHandler.postDelayed(this, 250);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (power != null) {
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wellgems:playback");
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

        loadArtwork();

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        MediaSession.Builder sessionBuilder = new MediaSession.Builder(this, new SessionPlayer(player))
                .setId("wellgems-spike");
        if (launch != null) {
            sessionBuilder.setSessionActivity(PendingIntent.getActivity(
                    this, 0, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        session = sessionBuilder.build();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID,
                    getString(app.wellsapps.wellgems.spike.R.string.playback_channel_name),
                    NotificationManager.IMPORTANCE_LOW);
            ch.setDescription(getString(app.wellsapps.wellgems.spike.R.string.playback_channel_description));
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        setMediaNotificationProvider(new DefaultMediaNotificationProvider.Builder(this)
                .setNotificationId(NOTIFICATION_ID).setChannelId(CHANNEL_ID).build());
        addSession(session);

        speech = new NativeSpeech(this, new NativeSpeech.Listener() {
            @Override
            public void onRange(String utteranceId, int start, int end) {
                mainHandler.post(() -> onSpeechRange(utteranceId, start, end));
            }

            @Override
            public void onDone(String utteranceId) {
                mainHandler.post(() -> onSpeechDone(utteranceId));
            }

            @Override
            public void onError(String utteranceId, String message) {
                mainHandler.post(() -> {
                    if (mode != Mode.SPEECH) return;
                    if (!utteranceId.isEmpty() && !utteranceId.equals(currentSpeechId)) return;
                    playingDesired = false;
                    freezeSpeechPosition();
                    releaseWakeLock();
                    abandonFallbackFocus();
                    Event e = new Event();
                    e.type = "error";
                    e.engine = "device";
                    e.charPos = speechAnchorChar;
                    e.message = message;
                    emit(e);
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

    /**
     * The real WellGems mark, from the web build Capacitor bundles into
     * assets/public (the repository is text-only, so the PNG lives there as
     * base64 and Vite decodes it at build time). Failure leaves a text-only card.
     */
    private void loadArtwork() {
        artworkPng = null;
        artworkUri = null;
        try (InputStream in = getAssets().open("public/icons/wellsgem-icon-512.png");
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            artworkPng = out.toByteArray();
            artworkUri = Uri.parse("file:///android_asset/public/icons/wellsgem-icon-512.png");
        } catch (Exception ignored) {
            // Artwork is decoration; a missing icon must never block playback.
        }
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
        String action = intent == null ? null : intent.getAction();
        if (ACTION_TOGGLE.equals(action)) {
            if (playingDesired) pause(); else play(engineName(), currentPart, currentPositionMs(), speechAnchorChar);
            return START_STICKY;
        }
        if (ACTION_PREVIOUS.equals(action)) {
            emit(queueEvent("queuePrevious"));
            return START_STICKY;
        }
        if (ACTION_NEXT.equals(action)) {
            emit(queueEvent("queueNext"));
            return START_STICKY;
        }
        if (ACTION_STOP.equals(action)) {
            stopAll();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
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
            // idle/errored player. The card persists for the whole reading.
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

    // ---- commands (called on the main thread via submit) --------------------------

    /** Configuration: the passage the web layer is about to play. Never starts the service. */
    public void loadPassage(String key, String title, String wellName, String text, long estimatedDurationMs) {
        stopInternal(false);
        model.load(key, title, wellName, text);
        currentPart = -1;
        resetSpeechPosition(0);
        emit(stateEvent("loaded"));
    }

    /** Configuration: replace the staged natural-voice parts for the loaded passage. */
    public void setParts(List<PassageModel.Part> parts) {
        model.setParts(parts);
    }

    /** Configuration: add (or replace) one staged part, e.g. after the web layer filled a gap. */
    public void setPart(int index, PassageModel.Part part) {
        model.setPart(index, part);
        // Parts the web layer stages while the natural voice is playing are
        // appended to the running playlist, so consecutive parts join without a
        // seam (the native answer to the web player's MediaSource stream).
        if (mode == Mode.AUDIO && playingDesired && part != null && !part.uri.isEmpty()
                && index == playlistBase + player.getMediaItemCount()) {
            player.addMediaItem(mediaItem(index, part));
        }
    }

    /**
     * The one playback command. Natural voice: play part {@code partIndex} from
     * {@code partPosMs} (a missing part is reported as a gap). Device voice: read
     * from {@code fromChar}. Either way this is what may start the foreground service.
     */
    public void play(String engine, int partIndex, long partPosMs, int fromChar) {
        if (model.isEmpty()) return;
        playingDesired = true;
        if ("natural".equals(engine) && model.hasPart(partIndex)) {
            playAudio(partIndex, Math.max(0, partPosMs));
        } else if ("natural".equals(engine)) {
            // Nothing staged for that part: let the web layer fetch it and call play again.
            playingDesired = false;
            Event e = new Event();
            e.type = "gap";
            e.engine = "natural";
            e.partIndex = Math.max(0, partIndex);
            emit(e);
            return;
        } else {
            speakFrom(Math.max(0, fromChar));
        }
    }

    public void pause() {
        if (!playingDesired && mode == Mode.NONE) return;
        playingDesired = false;
        freezeSpeechPosition();
        if (speech != null) speech.stop();
        if (player != null) player.pause();
        releaseWakeLock();
        abandonFallbackFocus();
        Event e = stateEvent("paused");
        emit(e);
    }

    public void stopAll() {
        stopInternal(true);
        emit(stateEvent("stopped"));
    }

    /** Seek inside the natural voice: another part and/or a position in it. */
    public void seekPart(int partIndex, long partPosMs) {
        if (!model.hasPart(partIndex)) return;
        long pos = Math.max(0, partPosMs);
        int inPlaylist = playlistBase < 0 ? -1 : partIndex - playlistBase;
        boolean inRunningPlaylist = mode == Mode.AUDIO && playingDesired
                && inPlaylist >= 0 && inPlaylist < player.getMediaItemCount();
        if (inRunningPlaylist) {
            player.seekTo(inPlaylist, pos);
            currentPart = partIndex;
        } else if (playingDesired && mode == Mode.AUDIO) {
            playAudio(partIndex, pos);
        } else {
            currentPart = partIndex;
            Event e = new Event();
            e.type = "position";
            e.engine = "natural";
            e.partIndex = partIndex;
            e.positionMs = pos;
            e.durationMs = model.part(partIndex).durationMs;
            e.elapsedMs = model.elapsedBeforeMs(partIndex) + pos;
            e.totalMs = model.totalMs();
            emit(e);
        }
    }

    /** Seek inside the device voice: there is no TTS timeline, so this re-reads from a word. */
    public void seekChar(int charIndex) {
        if (model.text().isEmpty()) return;
        int c = Math.max(0, Math.min(model.text().length(), charIndex));
        resetSpeechPosition(c);
        if (playingDesired && mode == Mode.SPEECH) {
            speakFrom(c);
        } else {
            Event e = new Event();
            e.type = "boundary";
            e.engine = "device";
            e.charPos = c;
            emit(e);
            refreshNotification();
        }
    }

    public void setRate(float nextRate) {
        long oldDuration = estimatedDurationMs();
        model.setRate(nextRate);
        long newDuration = estimatedDurationMs();
        if (oldDuration > 0 && newDuration > 0 && newDuration != oldDuration) {
            // Keep the bar at the same fraction of the passage across the
            // estimate rescale instead of jumping or sticking.
            double scale = (double) newDuration / oldDuration;
            speechAnchorMs = Math.round(speechAnchorMs * scale);
            speechFloorMs = Math.round(speechFloorMs * scale);
        }
        if (player != null) player.setPlaybackParameters(new PlaybackParameters(model.rate()));
        if (speech != null) speech.setRate(model.rate());
        // Apply at once to the passage being read, like the web player (which
        // restarts the device voice from the current word on a rate change).
        if (mode == Mode.SPEECH && playingDesired) speakFrom(speechAnchorChar);
    }

    public String describeVoices() {
        return speech == null ? "tts-unavailable" : speech.describeVoices();
    }

    public String stateJson() {
        return "{\"status\":\"" + (playingDesired ? "playing" : mode == Mode.NONE ? "idle" : "paused")
                + "\",\"engine\":\"" + engineName() + "\""
                + ",\"partIndex\":" + currentPart
                + ",\"partCount\":" + model.partCount()
                + ",\"playing\":" + playingDesired + "}";
    }

    // ---- playback internals --------------------------------------------------------

    private void playAudio(int partIndex, long posMs) {
        PassageModel.Part first = model.part(partIndex);
        if (first == null || first.uri.isEmpty()) return;
        mode = Mode.AUDIO;
        mirrorFallback = false;
        mirrorActive = false;
        if (speech != null) speech.stop();
        releaseWakeLock(); // ExoPlayer wake mode owns the CPU on this path
        // Every contiguous staged part from here on goes into ONE playlist, so
        // the session can run on through them without a gap; parts staged later
        // are appended by setPart.
        List<MediaItem> items = new ArrayList<>();
        int k = partIndex;
        while (model.hasPart(k) && !model.part(k).uri.isEmpty()) {
            items.add(mediaItem(k, model.part(k)));
            k++;
        }
        playlistBase = partIndex;
        currentPart = partIndex;
        player.setRepeatMode(Player.REPEAT_MODE_OFF);
        player.setVolume(1f);
        player.setPlaybackParameters(new PlaybackParameters(model.rate()));
        player.setMediaItems(items, /* startIndex= */ 0, Math.max(0, posMs));
        player.prepare();
        player.play();
        emit(stateEvent("playing"));
        emit(positionEvent());
    }

    private MediaItem mediaItem(int partIndex, PassageModel.Part part) {
        return new MediaItem.Builder()
                .setUri(part.uri)
                .setMediaId("part-" + partIndex)
                .setMediaMetadata(metadata())
                .build();
    }

    private void speakFrom(int charIndex) {
        String text = model.text();
        if (text.isEmpty()) {
            finishPassage();
            return;
        }
        int c = Math.max(0, Math.min(text.length(), charIndex));
        mode = Mode.SPEECH;
        mirrorFallback = false;
        ensureMirror();
        acquireWakeLock();
        speechStartChar = c;
        resetSpeechPosition(c);
        currentSpeechId = "passage-" + (++speechSeq);
        if (speech != null) {
            speech.setRate(model.rate());
            speech.speak(text.substring(c), currentSpeechId);
        }
        emit(stateEvent("playing"));
        emit(positionEvent());
    }

    private void onSpeechRange(String utteranceId, int start, int end) {
        if (!utteranceId.equals(currentSpeechId) || mode != Mode.SPEECH || !playingDesired) return;
        int from = speechStartChar + Math.max(0, start);
        speechAnchorChar = Math.min(model.text().length(), from);
        speechRangeEnd = Math.min(model.text().length(), speechStartChar + Math.max(start, end));
        speechAnchorMs = model.estimatedMsAtChar(speechAnchorChar);
        speechAnchorAtMs = System.currentTimeMillis();
        Event e = new Event();
        e.type = "boundary";
        e.engine = "device";
        e.charPos = speechAnchorChar;
        emit(e);
    }

    private void onSpeechDone(String utteranceId) {
        if (!utteranceId.equals(currentSpeechId) || mode != Mode.SPEECH || !playingDesired) return;
        finishPassage();
    }

    /**
     * Mirror TTS state onto a silence timeline so the session card, audio focus
     * and becoming-noisy handling are real during speech. In-memory source:
     * nothing to stage, so staging failure is impossible; a player error here
     * flips to the fallback notification instead of killing speech.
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
                    .setMediaId("wellgems-silence")
                    .setUri(silenceDataUri())
                    .setMediaMetadata(metadata())
                    .build());
            player.prepare();
            player.play();
            mirrorActive = true;
        } catch (RuntimeException e) {
            onMirrorFailure();
        }
    }

    /** One second of silent 8 kHz mono PCM in a data URI: the mirror's "audio". */
    private static String silenceDataUri() {
        int samples = 8000;
        byte[] wav = new byte[44 + samples * 2];
        wav[0] = 'R'; wav[1] = 'I'; wav[2] = 'F'; wav[3] = 'F';
        writeInt(wav, 4, 36 + samples * 2);
        wav[8] = 'W'; wav[9] = 'A'; wav[10] = 'V'; wav[11] = 'E';
        wav[12] = 'f'; wav[13] = 'm'; wav[14] = 't'; wav[15] = ' ';
        writeInt(wav, 16, 16);
        writeShort(wav, 20, 1);
        writeShort(wav, 22, 1);
        writeInt(wav, 24, 8000);
        writeInt(wav, 28, 16000);
        writeShort(wav, 32, 2);
        writeShort(wav, 34, 16);
        wav[36] = 'd'; wav[37] = 'a'; wav[38] = 't'; wav[39] = 'a';
        writeInt(wav, 40, samples * 2);
        return "data:audio/wav;base64," + Base64.getEncoder().encodeToString(wav);
    }

    private static void writeInt(byte[] b, int off, int v) {
        b[off] = (byte) v; b[off + 1] = (byte) (v >>> 8); b[off + 2] = (byte) (v >>> 16); b[off + 3] = (byte) (v >>> 24);
    }

    private static void writeShort(byte[] b, int off, int v) {
        b[off] = (byte) v; b[off + 1] = (byte) (v >>> 8);
    }

    private void onMirrorFailure() {
        mirrorFallback = true;
        mirrorActive = false;
        requestFallbackFocus();
        startForegroundCompat(buildFallbackNotification(true));
    }

    private void onPartEnded() {
        // The whole playlist finished; the next part is whatever follows its last item.
        int next = playlistBase + Math.max(1, player.getMediaItemCount());
        if (model.hasPart(next) && !model.part(next).uri.isEmpty()) {
            playAudio(next, 0);
        } else {
            // Staged parts exhausted: the web layer fetches the next one (or
            // reports the passage complete) and calls play again.
            playingDesired = false;
            Event e = new Event();
            e.type = "gap";
            e.engine = "natural";
            e.partIndex = next;
            e.elapsedMs = model.elapsedBeforeMs(next);
            e.totalMs = model.totalMs();
            emit(e);
        }
    }

    private void finishPassage() {
        playingDesired = false;
        boolean speechMode = mode == Mode.SPEECH;
        if (speechMode) {
            speechAnchorChar = model.text().length();
            speechRangeEnd = speechAnchorChar;
            speechAnchorMs = estimatedDurationMs();
            speechFloorMs = speechAnchorMs;
            speechAnchorAtMs = 0;
        }
        mode = Mode.NONE;
        if (speech != null) speech.stop();
        if (player != null) player.pause();
        releaseWakeLock();
        abandonFallbackFocus();
        Event e = new Event();
        e.type = "ended";
        e.engine = speechMode ? "device" : "natural";
        e.partIndex = currentPart;
        e.elapsedMs = speechMode ? estimatedDurationMs() : model.totalMs();
        e.totalMs = e.elapsedMs;
        emit(e);
    }

    private void stopInternal(boolean clearModel) {
        playingDesired = false;
        mode = Mode.NONE;
        mirrorFallback = false;
        mirrorActive = false;
        playlistBase = -1;
        if (speech != null) speech.stop();
        if (player != null) {
            player.stop();
            player.clearMediaItems();
        }
        releaseWakeLock();
        abandonFallbackFocus();
        if (clearModel) {
            model.clear();
            currentPart = -1;
        }
    }

    private void tick() {
        if (!playingDesired) return;
        if (mode == Mode.AUDIO && player != null && player.isPlaying()) {
            emit(positionEvent());
        } else if (mode == Mode.SPEECH) {
            emit(positionEvent());
        }
    }

    private Event positionEvent() {
        Event e = new Event();
        e.type = "position";
        e.engine = engineName();
        e.totalMs = mode == Mode.SPEECH ? estimatedDurationMs() : model.totalMs();
        if (mode == Mode.SPEECH) {
            e.charPos = speechAnchorChar;
            e.positionMs = speechPositionMs();
            e.durationMs = estimatedDurationMs();
            e.elapsedMs = e.positionMs;
        } else if (mode == Mode.AUDIO && playlistBase >= 0) {
            // Which playlist item is playing tells us which part; the model
            // may hold parts beyond the playlist (staged with a gap).
            currentPart = playlistBase + Math.max(0, player.getCurrentMediaItemIndex());
            PassageModel.Part part = model.part(Math.min(currentPart, model.partCount() - 1));
            e.partIndex = currentPart;
            e.positionMs = Math.max(0, player != null ? player.getCurrentPosition() : 0);
            e.durationMs = part == null ? 0 : part.durationMs;
            e.elapsedMs = model.elapsedBeforeMs(currentPart) + e.positionMs;
            e.totalMs = model.totalMs();
        }
        return e;
    }

    private long currentPositionMs() {
        if (mode == Mode.AUDIO && player != null) return Math.max(0, player.getCurrentPosition());
        if (mode == Mode.SPEECH) return speechPositionMs();
        return 0;
    }

    private Event stateEvent(String state) {
        Event e = new Event();
        e.type = "state";
        e.state = state;
        e.engine = engineName();
        e.partIndex = currentPart;
        e.positionMs = currentPositionMs();
        e.charPos = mode == Mode.SPEECH ? speechAnchorChar : -1;
        return e;
    }

    private MediaMetadata metadata() {
        MediaMetadata.Builder builder = new MediaMetadata.Builder()
                .setTitle(model.title().isEmpty() ? "WellGems" : model.title())
                .setArtist(model.wellName().isEmpty() ? "WellGems" : model.wellName())
                .setAlbumTitle("WellGems");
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
                else if (playWhenReady && !playingDesired) speakFrom(speechAnchorChar);
            } else if (mode == Mode.AUDIO) {
                if (!playWhenReady && playingDesired) {
                    playingDesired = false;
                    emit(stateEvent("paused"));
                } else if (playWhenReady && !playingDesired) {
                    playingDesired = true;
                    emit(stateEvent("playing"));
                }
            }
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_ENDED && mode == Mode.AUDIO && playingDesired) {
                onPartEnded();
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
                Event e = new Event();
                e.type = "error";
                e.engine = "natural";
                e.partIndex = currentPart;
                e.positionMs = currentPositionMs();
                e.message = "Audio playback failed (" + error.getErrorCodeName() + ").";
                emit(e);
            }
        }
    };

    // ---- fallback notification + focus (mirror-failure path) ------------------------

    private Notification buildFallbackNotification(boolean playing) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID,
                    getString(app.wellsapps.wellgems.spike.R.string.playback_channel_name),
                    NotificationManager.IMPORTANCE_LOW));
        }
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        String title = model.title().isEmpty() ? "WellGems" : model.title();
        String text = model.wellName().isEmpty() ? (playing ? "Reading" : "Paused") : model.wellName();
        // Same layout as the session card: the mark top-left, brand colour,
        // previous–pause/play–next (stop stays as the expanded extra).
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setColor(0xFF6B1E3F)
                .setColorized(true)
                .addAction(android.R.drawable.ic_media_previous, "Previous passage",
                        servicePendingIntent(ACTION_PREVIOUS, 3))
                .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        playing ? "Pause" : "Play", servicePendingIntent(ACTION_TOGGLE, 1))
                .addAction(android.R.drawable.ic_media_next, "Next passage",
                        servicePendingIntent(ACTION_NEXT, 4))
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop",
                        servicePendingIntent(ACTION_STOP, 2));
        if (artworkPng != null) {
            Bitmap icon = BitmapFactory.decodeByteArray(artworkPng, 0, artworkPng.length);
            if (icon != null) builder.setLargeIcon(icon);
        }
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

    private void emit(Event event) {
        EventSink current = sink;
        if (current != null) current.onEvent(event);
    }

    public static final String ACTION_TOGGLE = "app.wellsapps.wellgems.spike.TOGGLE";
    public static final String ACTION_STOP = "app.wellsapps.wellgems.spike.STOP";
    public static final String ACTION_PREVIOUS = "app.wellsapps.wellgems.spike.PREVIOUS";
    public static final String ACTION_NEXT = "app.wellsapps.wellgems.spike.NEXT";
}
