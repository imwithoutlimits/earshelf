package app.wellsapps.finishora.spike.audio;

import android.content.Context;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;

/**
 * The ExoPlayer path of the unified session (spike work item 3): server audio chunks
 * (https CDN URLs or IndexedDB copies staged into the app cache). The SAME instance is
 * handed to the MediaSession, so the lock-screen card, the notification and audio focus
 * have ONE owner across both voice paths - that is the core Media3 design decision of
 * the spike (docs/android-spike/MEDIA3-DESIGN.md).
 */
final class FinishoraPlayer {

    interface Listener {
        void onChunkEnded();

        void onError(String message);

        void onPlayingChanged(boolean playing);

        void onPlayWhenReadyChanged(boolean playWhenReady, int reason);
    }

    private final ExoPlayer player;

    FinishoraPlayer(Context context, Listener listener) {
        player = new ExoPlayer.Builder(context)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                        .build(), /* handleAudioFocus= */ true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();
        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) listener.onChunkEnded();
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                listener.onError(error.errorCodeName != null ? error.errorCodeName : "Audio playback failed.");
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                listener.onPlayingChanged(isPlaying);
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                listener.onPlayWhenReadyChanged(playWhenReady, reason);
            }
        });
    }

    ExoPlayer player() { return player; }

    void playMediaItem(MediaItem item, long startMs) {
        player.setRepeatMode(Player.REPEAT_MODE_OFF);
        player.setVolume(1f);
        player.setMediaItem(item, startMs);
        player.prepare();
        player.play();
    }

    /** SPEECH-mode mirror: a looping, silent placeholder that makes the session report a true "playing" state while the device voice talks. */
    void playSilenceMirror(MediaItem silence) {
        player.setRepeatMode(Player.REPEAT_MODE_ONE);
        player.setVolume(0f);
        player.setMediaItem(silence);
        player.prepare();
        player.play();
    }

    void pause() { player.pause(); }

    void play() { player.play(); }

    void clearItems() { player.clearMediaItems(); }

    void setRate(float rate) { player.setPlaybackParameters(new PlaybackParameters(rate)); }

    long positionMs() { return player.getCurrentPosition(); }

    boolean isPlaying() { return player.isPlaying(); }

    void release() { player.release(); }
}
