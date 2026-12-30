import { createServer } from 'node:http';
import { once } from 'node:events';
import { CacheBudgetCoordinator } from '@main/services/cacheBudgetCoordinator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRemoteImage, validateRemoteImageUrl } from '@main/services/remoteImage';
import { copyThumbnailImage, fetchThumbnailImage } from '@main/services/thumbnailService';
import { ScrubPreviewService } from '@main/services/scrubPreviewService';

const { fetchImage, decode, write } = vi.hoisted(() => ({
  fetchImage: vi.fn(),
  decode: vi.fn(),
  write: vi.fn()
}));
vi.mock('electron', () => ({
  clipboard: { write },
  ClipboardItem: class {
    constructor(readonly values: Record<string, Blob>) {}
  },
  net: { fetch: fetchImage },
  nativeImage: { createFromBuffer: decode }
}));

const url = new URL('https://example.test/thumbnail.png');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
);
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('bounded remote artwork', () => {
  it('awaits PNG clipboard writes and reports rejected operations without touching the OS clipboard', async () => {
    fetchImage.mockImplementation(() => new Response(png));
    decode.mockReturnValue({ isEmpty: () => false, toPNG: () => png });
    write
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Clipboard unavailable'));
    expect(await copyThumbnailImage({ url: url.href })).toMatchObject({ ok: true });
    const image = write.mock.calls[0][0][0].values['image/png'] as Blob;
    expect(image.type).toBe('image/png');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
    expect(await copyThumbnailImage({ url: url.href })).toMatchObject({
      ok: false,
      error: { code: 'PROCESS_FAILED' }
    });
  });
  it('limits URLs to unauthenticated HTTP(S)', () => {
    expect(validateRemoteImageUrl('file:///image.png')).toBeNull();
    expect(validateRemoteImageUrl('https://user@example.test/img')).toBeNull();
    expect(validateRemoteImageUrl(url.href)?.href).toBe(url.href);
  });

  it.each(['image/png; charset=binary', 'application/octet-stream', undefined])(
    'sniffs real PNG bytes with %s MIME',
    async (type) => {
      fetchImage.mockResolvedValueOnce(
        new Response(png, { headers: type ? { 'content-type': type } : {} })
      );
      expect(await fetchRemoteImage(url)).toEqual({
        buffer: png,
        contentType: 'image/png',
        extension: 'png'
      });
      expect(fetchImage).toHaveBeenCalledWith(
        url.href,
        expect.objectContaining({ credentials: 'omit' })
      );
    }
  );

  it('does not forward authentication headers from preview metadata', async () => {
    fetchImage.mockResolvedValueOnce(new Response(png));
    const service = new ScrubPreviewService();
    const request = {
      url: url.href,
      headers: { Cookie: 'private', Authorization: 'private', Referer: 'https://example.test/' }
    };
    const result = await service.fetchScrubPreviewFragment(request);
    expect(result.ok).toBe(true);
    expect(fetchImage.mock.calls[0][1].headers).toEqual({ Referer: 'https://example.test/' });
  });

  it.each(['image/jpeg', 'text/html', 'image/svg+xml'])(
    'rejects invalid image MIME %s',
    async (type) => {
      fetchImage.mockResolvedValueOnce(new Response(png, { headers: { 'content-type': type } }));
      await expect(fetchRemoteImage(url)).rejects.toThrow(/content type/);
    }
  );

  it('keeps a proportionally scaled notification icon instead of the full thumbnail', async () => {
    const icon = {};
    const resize = vi.fn(() => icon);
    decode.mockReturnValue({
      isEmpty: () => false,
      getSize: () => ({ width: 1920, height: 1080 }),
      resize
    });
    fetchImage.mockResolvedValueOnce(new Response(png));
    expect(await fetchThumbnailImage(url.href)).toBe(icon);
    expect(resize).toHaveBeenCalledExactlyOnceWith({ width: 256 });
  });

  it('rejects truncated and oversized images before native decoding', async () => {
    const enormous = Buffer.from(png);
    enormous.writeUInt32BE(6000, 16);
    enormous.writeUInt32BE(6000, 20);
    for (const body of [enormous, png.subarray(0, 8)]) {
      fetchImage.mockResolvedValueOnce(new Response(body));
      expect(await fetchThumbnailImage(url.href)).toBeNull();
    }
    expect(decode).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'cancels oversized artwork, Content-Length present %s',
    async (declared) => {
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          if (!declared) {
            controller.enqueue(new Uint8Array(8 * 1024 * 1024));
            controller.enqueue(new Uint8Array(1));
          }
        },
        cancel
      });
      fetchImage.mockResolvedValueOnce(
        new Response(body, { headers: declared ? { 'content-length': '99999999' } : {} })
      );
      await expect(fetchRemoteImage(url)).rejects.toThrow(/size/);
      expect(cancel).toHaveBeenCalledOnce();
    }
  );

  it('falls back on a bounded notification deadline even when headers stall', async () => {
    vi.useFakeTimers();
    fetchImage.mockImplementationOnce(() => new Promise(() => {}));
    const thumbnail = fetchThumbnailImage(url.href);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await thumbnail).toBeNull();
    expect(fetchImage.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('cancels stalled body reads and frees concurrent request slots', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    fetchImage.mockImplementation(() => new Response(new ReadableStream({ cancel })));
    const pending = Promise.allSettled(Array.from({ length: 8 }, () => fetchRemoteImage(url)));
    await expect(fetchRemoteImage(url)).rejects.toThrow(/Too many/);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await pending).every((result) => result.status === 'rejected')).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(8);
    fetchImage.mockResolvedValueOnce(new Response(png));
    expect((await fetchRemoteImage(url)).extension).toBe('png');
  });
});

it('reads chunked local formats, drops invalid content and releases cache memory under pressure', async () => {
  // Generated 16x16 black frames. No internet, filesystem, or native image decoder.
  const frames: Record<string, Buffer> = {
    png,
    ...Object.fromEntries(
      Object.entries({
        gif: 'R0lGODlhEAAQAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEAQAfACwAAAAAEAAQAAAIHQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFgQEBADs=',
        webp: 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQABAAAgA0JaQAA3AA/vv9UAA=',
        jpg: '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYzLjI0LjEwMAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABLAAEBAAAAAAAAAAAAAAAAAAAACAEBAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIABAAEAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AJ/AB//Z'
      }).map(([key, data]) => [key, Buffer.from(data, 'base64')])
    )
  };
  let requests = 0;
  const server = createServer((request, response) => {
    requests++;
    const frame = frames[request.url!.slice(1)] ?? Buffer.from('not an image');
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    response.write(frame.subarray(0, 6));
    response.end(frame.subarray(6));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing local port');
    const local = 'http://127.0.0.1:' + address.port + '/';
    fetchImage.mockImplementation((url: string, options: RequestInit) => fetch(url, options));
    for (const [key, data] of Object.entries(frames)) {
      const image = await fetchRemoteImage(new URL(local + key));
      expect(image.extension).toBe(key);
      expect(image.buffer.equals(data)).toBe(true);
    }
    await expect(fetchRemoteImage(new URL(local + 'invalid'))).rejects.toThrow(/invalid/);
    const budget = new CacheBudgetCoordinator(4096);
    const cache = new ScrubPreviewService(budget);
    const results = await Promise.all(
      Array.from({ length: 100 }, () => cache.fetchScrubPreviewFragment({ url: local + 'png' }))
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(requests).toBe(6);
    const retained = budget.getTotalSizeBytes();
    expect(retained).toBeGreaterThan(0);
    expect(cache.getRetainedSizeBytes()).toBe(retained);
    budget.setLimitBytes(retained - 1);
    expect(cache.hasClearableEntries()).toBe(false);
    budget.setLimitBytes(0);
    await cache.fetchScrubPreviewFragment({ url: local + 'png' });
    expect(requests).toBe(7);
    expect(cache.getRetainedSizeBytes()).toBe(0);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
