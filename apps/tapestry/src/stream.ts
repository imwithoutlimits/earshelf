/** Feeds the parts of one passage into a single unbroken audio stream, so there is no seam or wait between them. */
export const canStream = (): boolean => typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg');

export function openStream(from: number, count: number, load: (i: number) => Promise<string>, failed: (e: unknown) => void) {
  const media = new MediaSource();
  const url = URL.createObjectURL(media);
  /** Where each part begins, in seconds of the joined stream. */
  const starts: number[] = [];
  let closed = false;
  media.addEventListener('sourceopen', () => {
    void (async () => {
      const buffer = media.addSourceBuffer('audio/mpeg');
      buffer.mode = 'sequence';
      // Every remaining part is requested as soon as the one before has arrived, well ahead of the listener.
      for (let i = from; i < count && !closed; i++) {
        const bytes = await (await fetch(await load(i))).arrayBuffer();
        if (closed || media.readyState !== 'open') return;
        starts[i] = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0;
        await new Promise<void>((ok, no) => {
          buffer.addEventListener('updateend', () => ok(), { once: true });
          buffer.addEventListener('error', () => no(new Error('The audio could not be joined.')), { once: true });
          buffer.appendBuffer(bytes);
        });
      }
      if (!closed && media.readyState === 'open') media.endOfStream();
    })().catch((e) => {
      if (closed) return;
      // Report first, then close the stream, so whatever is already loaded still plays out.
      failed(e);
      if (media.readyState === 'open') media.endOfStream();
    });
  }, { once: true });
  return { url, from, starts, close() { closed = true; URL.revokeObjectURL(url); } };
}
export type Stream = ReturnType<typeof openStream>;
