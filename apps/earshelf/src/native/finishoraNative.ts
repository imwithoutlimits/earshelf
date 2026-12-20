import { plugin } from './capacitor';

/**
 * Typed surface of the FinishoraNative Android plugin (nativekit/FinishoraNativePlugin).
 * Every call rejects with a clear error when the shell is missing, so callers can fall
 * back to the plain web paths.
 */

export interface NativeSharedFileMeta { name: string; mime: string; path: string; bytes: number }

export type NativePendingShare =
  | { kind: 'text'; text: string; title?: string }
  | { kind: 'url'; url: string }
  | { kind: 'files'; files: NativeSharedFileMeta[]; error?: string };

export interface PickedNativeFile { name: string; mime: string; dataB64: string }

export interface NativeShellInfo { platform: string; appId: string; appVersion: string; sdkInt: number; device: string }

export interface SpeechProbeResult {
  recognizerAvailable: boolean;
  micPermission: 'granted' | 'denied';
  tts?: {
    initStatus: string;
    engine?: string;
    engines?: string[];
    defaultVoice?: string | null;
    voiceCount: number;
    voices: Array<{ name: string; locale: string; quality: number; networkRequired: boolean }>;
  };
  ttsError?: string;
  ttsTimeout?: boolean;
  probeError?: string;
}

const PLUGIN = 'FinishoraNative';

function call<T>(method: string, args: Record<string, unknown> = {}): Promise<T> {
  const p = plugin(PLUGIN);
  const fn = p ? (p as Record<string, unknown>)[method] : undefined;
  if (!p || typeof fn !== 'function') {
    return Promise.reject(new Error('The Finishora native shell is not available in this build.'));
  }
  return (fn as (a: Record<string, unknown>) => Promise<T>)(args);
}

export const nativeShell = {
  available: (): boolean => plugin(PLUGIN) !== null,
  info: (): Promise<NativeShellInfo> => call<NativeShellInfo>('shellInfo'),
};

export const nativeSecureStore = {
  set: (key: string, value: string): Promise<void> => call<void>('secureStoreSet', { key, value }),
  get: (key: string): Promise<string | null> => call<{ value: string | null }>('secureStoreGet', { key }).then((r) => r.value ?? null),
  remove: (key: string): Promise<void> => call<void>('secureStoreRemove', { key }),
  keys: (): Promise<string[]> => call<{ keys: string[] }>('secureStoreKeys').then((r) => r.keys ?? []),
  clear: (): Promise<void> => call<void>('secureStoreClear'),
};

export const nativeTabs = {
  openUrl: (url: string): Promise<{ opened: boolean; url: string }> => call<{ opened: boolean; url: string }>('openUrl', { url }),
};

export const nativeImport = {
  pick: (multiple: boolean): Promise<{ picked: boolean; files: PickedNativeFile[] }> =>
    call<{ picked: boolean; files: PickedNativeFile[] }>('pickDocument', { multiple }),
  pendingShare: (): Promise<NativePendingShare | null> =>
    call<{ share: NativePendingShare | null }>('getPendingShare').then((r) => r.share ?? null),
  readFile: (file: NativeSharedFileMeta): Promise<string> =>
    call<{ dataB64: string }>('readSharedFile', { path: file.path, name: file.name, mime: file.mime }).then((r) => r.dataB64),
  clearShared: (): Promise<void> => call<void>('clearSharedFiles'),
};

export const nativeSpeech = {
  probe: (): Promise<SpeechProbeResult> => call<SpeechProbeResult>('speechProbe'),
  requestMic: (): Promise<boolean> => call<{ granted: boolean }>('requestMicPermission').then((r) => r.granted),
};
