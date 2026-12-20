import test from 'node:test';
import assert from 'node:assert/strict';

import { base64ToBytes, bytesToFile, toAppShare } from './shareToImport.ts';
import { nativeSecureStore } from './finishoraNative.ts';
import { __resetForTests, installNativeBridge, setNativeShareHandler } from './install.ts';
import { getCapacitor, isNativePlatform, nativePlatformName, plugin } from './capacitor.ts';

interface FakePlugin {
  addListener?: (event: string, listener: (data: unknown) => void) => Promise<{ remove: () => Promise<void> }>;
  [method: string]: unknown;
}

interface FakeCapacitor {
  isNativePlatform: () => boolean;
  getPlatform: () => string;
  Plugins: Record<string, FakePlugin>;
}

function withCapacitor(capacitor: FakeCapacitor | null): void {
  (globalThis as unknown as { window?: unknown }).window = capacitor ? { Capacitor: capacitor } : {};
}

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

test('the Capacitor global is only visible when the shell injects it', () => {
  withCapacitor(null);
  assert.equal(getCapacitor(), null);
  assert.equal(isNativePlatform(), false);
  assert.equal(nativePlatformName(), 'web');
  assert.equal(plugin('FinishoraNative'), null);
  withCapacitor({ isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} });
  assert.equal(isNativePlatform(), true);
  assert.equal(nativePlatformName(), 'android');
  assert.equal(plugin('FinishoraNative'), null);
});

test('native calls reject with a clear error when the shell is missing', async () => {
  withCapacitor(null);
  await assert.rejects(() => nativeSecureStore.get('k'), /not available/);
});

test('base64 payloads become File objects the importers can read', () => {
  assert.equal(Buffer.from(base64ToBytes('SGVsbG8=')).toString('utf8'), 'Hello');
  assert.equal(base64ToBytes('').length, 0);
  const file = bytesToFile({ name: 'book.epub', mime: 'application/epub+zip', dataB64: b64('EPUB!') });
  assert.equal(file.name, 'book.epub');
  assert.equal(file.type, 'application/epub+zip');
});

test('text and url shares pass through unchanged', async () => {
  const text = await toAppShare({ kind: 'text', text: 'Read me', title: 'A share' });
  assert.deepEqual(text, { kind: 'text', text: 'Read me', title: 'A share' });
  const url = await toAppShare({ kind: 'url', url: 'https://example.org/article' });
  assert.deepEqual(url, { kind: 'url', url: 'https://example.org/article' });
});

test('staged share files are read from the shell and turned into File objects', async () => {
  let asked: unknown;
  withCapacitor({
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      FinishoraNative: {
        readSharedFile: async (args: unknown) => {
          asked = args;
          return { dataB64: b64('PDFBYTES') };
        },
      },
    },
  });
  const payload = await toAppShare({ kind: 'files', files: [{ name: 'a.pdf', mime: 'application/pdf', path: 'staged-1', bytes: 8 }] });
  assert.deepEqual(asked, { path: 'staged-1', name: 'a.pdf', mime: 'application/pdf' });
  assert.equal(payload.kind, 'files');
  const files = (payload as { kind: 'files'; files: File[] }).files;
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'a.pdf');
  assert.equal(await files[0].text(), 'PDFBYTES');
});

test('one unreadable staged file is skipped, not fatal', async () => {
  withCapacitor({
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      FinishoraNative: {
        readSharedFile: async (args: unknown) => {
          if ((args as { path: string }).path === 'gone') throw new Error('no longer staged');
          return { dataB64: b64('ok') };
        },
      },
    },
  });
  const payload = await toAppShare({ kind: 'files', files: [
    { name: 'gone.pdf', mime: 'application/pdf', path: 'gone', bytes: 1 },
    { name: 'ok.txt', mime: 'text/plain', path: 'there', bytes: 2 },
  ] });
  const files = (payload as { kind: 'files'; files: File[] }).files;
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'ok.txt');
});

test('installNativeBridge replays the cold-start share to the handler registered later', async () => {
  __resetForTests();
  let pulls = 0;
  let listenerCount = 0;
  withCapacitor({
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      FinishoraNative: {
        getPendingShare: async () => {
          pulls++;
          return { share: { kind: 'text', text: 'cold start' } };
        },
        addListener: async () => {
          listenerCount++;
          return { remove: async () => { } };
        },
      },
    },
  });
  const seen: string[] = [];
  await installNativeBridge(); // handler not registered yet: buffered
  assert.equal(listenerCount, 1);
  setNativeShareHandler((payload) => { if (payload.kind === 'text') seen.push(payload.text); });
  assert.deepEqual(seen, ['cold start']);
  await installNativeBridge(); // a second boot is a no-op
  assert.deepEqual(seen, ['cold start']);
  assert.equal(pulls, 1);
});

test('live share events trigger a pull that reaches the handler', async () => {
  __resetForTests();
  let emit: ((data: unknown) => void) | null = null;
  withCapacitor({
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      FinishoraNative: {
        getPendingShare: async () => ({ share: { kind: 'url', url: 'https://example.org/live' } }),
        addListener: async (_event: string, listener: (data: unknown) => void) => {
          emit = listener;
          return { remove: async () => { } };
        },
      },
    },
  });
  const seen: Array<{ kind: string; url?: string }> = [];
  setNativeShareHandler((payload) => seen.push(payload));
  await installNativeBridge();
  assert.ok(emit);
  (emit as unknown as (data: unknown) => void)({ kind: 'url' }); // event payload unused; the handler pulls
  await new Promise((resolve) => setTimeout(resolve, 10)); // the delivery is async
  assert.deepEqual(seen, [{ kind: 'url', url: 'https://example.org/live' }]);
});
