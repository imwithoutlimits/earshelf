import { useCallback, useEffect, useRef, useState } from "react";

export type TtsProvider = "kokoro" | "deepgram";

export interface NarrateFnParams {
  text: string;
  provider?: TtsProvider;
  title?: string;
  voice?: string;
  speed?: number;
  sourceType?: "article" | "scripture" | "note" | "upload";
  sourceId?: string;
  saveToLibrary?: boolean;
}

export function useNaturalNarration(
  narrateRequest: (params: NarrateFnParams) => Promise<{ audioUrl: string; r2Key: string }>
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentAudioUrl, setCurrentAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current = null;
      }
    };
  }, []);

  const stop = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setIsPlaying(false);
  }, []);

  const togglePlayPause = useCallback(async () => {
    if (!audioRef.current) return;
    if (audioRef.current.paused) {
      await audioRef.current.play();
      setIsPlaying(true);
    } else {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  }, []);

  const playNarration = useCallback(
    async (params: NarrateFnParams) => {
      setError(null);
      setIsLoading(true);

      try {
        if (audioRef.current) {
          audioRef.current.pause();
        }

        const { audioUrl } = await narrateRequest(params);
        setCurrentAudioUrl(audioUrl);

        const audio = new Audio();
        audio.crossOrigin = "anonymous";
        audio.preload = "auto";
        audio.src = audioUrl;
        audioRef.current = audio;

        audio.onended = () => setIsPlaying(false);
        audio.onerror = () => {
          setError("Audio playback failed while loading the generated narration stream.");
          setIsPlaying(false);
        };

        await audio.play();
        setIsPlaying(true);
      } catch (err: any) {
        setError(err?.message || "Failed to generate natural narration.");
        setIsPlaying(false);
      } finally {
        setIsLoading(false);
      }
    },
    [narrateRequest]
  );

  return {
    playNarration,
    togglePlayPause,
    stop,
    isLoading,
    isPlaying,
    error,
    currentAudioUrl,
  };
}
