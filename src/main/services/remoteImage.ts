import { net } from 'electron';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_EDGE = 8192;
const MAX_PIXELS = 16 * 1024 * 1024;
const MAX_IN_FLIGHT = 8;
let inFlight = 0;

export type RemoteImage = {
  buffer: Buffer;
  extension: 'jpg' | 'png' | 'webp' | 'gif';
  contentType: string;
};

export function validateRemoteImageUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

type ImageHeader = [extension: RemoteImage['extension'], width: number, height: number];

// Inspect dimensions before NativeImage or the renderer allocates decoded pixels.
// The actual decoder remains responsible for validating compressed pixel data.
function imageHeader(data: Buffer): ImageHeader | undefined {
  if (data.length < 13) return;
  if (
    data.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n' &&
    data.length >= 33 &&
    data.toString('ascii', 12, 16) === 'IHDR'
  ) {
    return ['png', data.readUInt32BE(16), data.readUInt32BE(20)];
  }
  if (['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6))) {
    return ['gif', data.readUInt16LE(6), data.readUInt16LE(8)];
  }
  if (
    data.length >= 30 &&
    data.toString('ascii', 0, 4) === 'RIFF' &&
    data.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const frame = data.toString('ascii', 12, 16);
    if (frame === 'VP8X') return ['webp', data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
    if (frame === 'VP8L' && data[20] === 0x2f) {
      const sizes = data.readUInt32LE(21);
      return ['webp', (sizes & 0x3fff) + 1, ((sizes >>> 14) & 0x3fff) + 1];
    }
    if (frame === 'VP8 ' && data.readUIntBE(23, 3) === 0x9d012a)
      return ['webp', data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
  }
  if (data.readUInt16BE(0) === 0xffd8) {
    // JPEG frame dimensions follow variable-length EXIF and quantization tables.
    let offset = 2;
    while (offset + 4 <= data.length && data[offset] === 0xff) {
      if (data[offset + 1] === 0xff) {
        offset++;
        continue;
      }
      const marker = data[offset + 1];
      const length = data.readUInt16BE(offset + 2);
      if (length < 2 || offset + 2 + length > data.length || marker === 0xda || marker === 0xd9)
        break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        return ['jpg', data.readUInt16BE(offset + 7), data.readUInt16BE(offset + 5)];
      }
      offset += length + 2;
    }
  }
  return;
}

function checkImage(buffer: Buffer, declared: string | undefined): RemoteImage {
  const header = imageHeader(buffer);
  if (!header) throw new Error('Unsupported or invalid image.');
  const [extension, width, height] = header;
  const contentType = extension === 'jpg' ? 'image/jpeg' : 'image/' + extension;
  if (
    declared &&
    declared !== 'application/octet-stream' &&
    declared.replace(/^image\/jpg$/, 'image/jpeg') !== contentType
  )
    throw new Error('Image content type does not match its data.');
  if (!width || !height || width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS)
    throw new Error('Image dimensions exceed the allowed size.');
  return { buffer, contentType, extension };
}

async function readImage(
  url: URL,
  headers: Record<string, string> | undefined,
  signal: AbortSignal
): Promise<RemoteImage> {
  const response = await net.fetch(url.toString(), { headers, signal, credentials: 'omit' });
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No image data received.');
  const cancel = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    if (!response.ok) throw new Error(`Image request failed with status ${response.status}.`);
    const declared = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (
      declared &&
      declared !== 'application/octet-stream' &&
      !/^image\/(?:jpe?g|gif|webp|png)$/.test(declared)
    )
      throw new Error('Unsupported image content type.');
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_BYTES) throw new Error('Image exceeds the allowed size.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error('Image exceeds the allowed size.');
      chunks.push(value);
    }
    return checkImage(Buffer.concat(chunks, size), declared);
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export async function fetchRemoteImage(
  url: URL,
  headers?: Record<string, string>,
  timeoutMs = 10_000
): Promise<RemoteImage> {
  if (inFlight >= MAX_IN_FLIGHT) throw new Error('Too many image requests.');
  inFlight++;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('Image request timed out.');
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([readImage(url, headers, controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
    inFlight--;
  }
}
