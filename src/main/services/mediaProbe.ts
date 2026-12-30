import { open } from 'node:fs/promises';
import { isAudioOnlyFormat } from '../../shared/formatOptions';
import type { NormalizedTrimRange } from '../../shared/trim';
import type { AudioCodec, ExportSettings, VideoCodec } from '../../shared/types';
import { captureProcess } from '../utils/process';

const PRORES_CODEC_MARKERS = ['prores', 'apch', 'apcn', 'apcs', 'apco', 'ap4h', 'ap4x'] as const;

// Limit diagnostics even if the demuxer encounters a long run of bad packets.
const PROBE_CAPTURE_LIMITS = { maxStdoutBytes: 16 * 1024 * 1024, stderrTailBytes: 256 * 1024 };

export type MediaProbeStream = {
  index?: number;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  side_data_list?: Array<{ rotation?: number }>;
  start_time?: string;
  duration?: string;
  codec_type?: string;
  codec_name?: string;
  codec_tag_string?: string;
  codec_long_name?: string;
  profile?: string;
};

export type MediaProbeResult = {
  streams: MediaProbeStream[];
  format?: {
    format_name?: string;
    duration?: string;
    start_time?: string;
    tags?: { major_brand?: string };
  };
  matroskaDocType?: 'matroska' | 'webm';
};

export type CodecVerificationResult = { ok: true } | { ok: false; reason: string };

function normalizeCodecText(value?: string): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function streamCodecText(stream: MediaProbeStream): string {
  // Both MP3 and AAC may carry the mp4a tag. Trust the decoder's name first.
  if (stream.codec_name) return normalizeCodecText(stream.codec_name);
  return [stream.codec_tag_string, stream.codec_long_name, stream.profile]
    .map(normalizeCodecText)
    .filter(Boolean)
    .join(' ');
}

export function videoCodecMatches(stream: MediaProbeStream, requested: VideoCodec): boolean {
  if (requested === 'auto') {
    return true;
  }

  const codecText = streamCodecText(stream);
  if (requested === 'h264') return codecText.includes('h264') || codecText.includes('avc');
  if (requested === 'h265') return codecText.includes('h265') || codecText.includes('hevc');
  if (requested === 'av1') return codecText.includes('av1') || codecText.includes('av01');
  if (requested === 'vp9') return codecText.includes('vp9') || codecText.includes('vp09');
  if (requested === 'prores')
    return PRORES_CODEC_MARKERS.some((marker) => codecText.includes(marker));
  return false;
}

export function audioCodecMatches(stream: MediaProbeStream, requested: AudioCodec): boolean {
  if (requested === 'auto') {
    return true;
  }

  const codecText = streamCodecText(stream);
  if (requested === 'aac' || requested === 'm4a') {
    return codecText.includes('aac') || codecText.includes('mp4a');
  }
  if (requested === 'opus') return codecText.includes('opus');
  if (requested === 'vorbis') return codecText.includes('vorbis');
  if (requested === 'mp3') return codecText.includes('mp3');
  return false;
}

export function verifySelectedCodecs(
  settings: ExportSettings,
  probe: MediaProbeResult
): CodecVerificationResult {
  const videoStream = probe.streams.find((stream) => stream.codec_type === 'video');
  const audioStream = probe.streams.find((stream) => stream.codec_type === 'audio');

  if (!isAudioOnlyFormat(settings.outputFormat) && settings.videoCodec !== 'auto') {
    if (!videoStream) {
      return {
        ok: false,
        reason: `Expected ${settings.videoCodec} video, but no video stream exists.`
      };
    }

    if (!videoCodecMatches(videoStream, settings.videoCodec)) {
      return {
        ok: false,
        reason: `Expected ${settings.videoCodec} video, found ${videoStream.codec_name ?? 'unknown'}.`
      };
    }
  }

  if (settings.audioCodec !== 'auto') {
    if (!audioStream) {
      return {
        ok: false,
        reason: `Expected ${settings.audioCodec} audio, but no audio stream exists.`
      };
    }

    if (!audioCodecMatches(audioStream, settings.audioCodec)) {
      return {
        ok: false,
        reason: `Expected ${settings.audioCodec} audio, found ${audioStream.codec_name ?? 'unknown'}.`
      };
    }
  }

  return { ok: true };
}

export function assertSelectedCodecs(
  settings: ExportSettings,
  probe: MediaProbeResult,
  fileLabel: string
): void {
  const verification = verifySelectedCodecs(settings, probe);
  if (!verification.ok) {
    throw new Error(`Codec verification failed for ${fileLabel}: ${verification.reason}`);
  }
}

function parseProbeOutput(stdout: string): MediaProbeResult {
  const parsed = JSON.parse(stdout) as unknown;
  if (
    typeof parsed !== 'object' ||
    parsed == null ||
    !Array.isArray((parsed as { streams?: unknown }).streams)
  ) {
    throw new Error('ffprobe returned an unexpected response.');
  }

  const { streams, format } = parsed as MediaProbeResult;
  return {
    // Embedded album art cannot satisfy a video request.
    streams: streams.filter(
      (stream: MediaProbeStream & { disposition?: { attached_pic?: number } }) =>
        !stream.disposition?.attached_pic
    ),
    format
  };
}

// FFprobe uses the same demuxer for WebM and general Matroska. Inspect the
// standard EBML DocType (0x4282) near the start of the header. An ambiguous
// source can still be losslessly remuxed into the requested format.
async function readMatroskaDocType(path: string): Promise<MediaProbeResult['matroskaDocType']> {
  const file = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4096));
    const header = buffer.subarray(0, bytesRead);
    const tag = header.indexOf(Buffer.from([0x42, 0x82]));
    if (tag < 0) return undefined;
    // Match only a complete, short length-prefixed DocType value.
    if (header[tag + 2] === 0x84 && header.toString('latin1', tag + 3, tag + 7) === 'webm')
      return 'webm';
    if (header[tag + 2] === 0x88 && header.toString('latin1', tag + 3, tag + 11) === 'matroska')
      return 'matroska';
    return undefined;
  } finally {
    await file.close();
  }
}

export async function probeMediaFile(
  ffprobePath: string,
  filePath: string,
  signal?: AbortSignal
): Promise<MediaProbeResult> {
  const result = await captureProcess(
    ffprobePath,
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_entries',
      [
        'stream=index,width,height,avg_frame_rate,r_frame_rate,start_time,duration,codec_type,codec_name,codec_tag_string,codec_long_name,profile',
        'stream_side_data=rotation',
        'stream_disposition=attached_pic',
        'format=format_name,start_time,duration',
        'format_tags=major_brand'
      ].join(':'),
      filePath
    ],
    { signal, ...PROBE_CAPTURE_LIMITS }
  );

  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || `ffprobe exited with code ${result.exitCode}.`);
  }

  let probe: MediaProbeResult;
  try {
    probe = parseProbeOutput(result.stdout);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse ffprobe output: ${message}`);
  }
  const names = probe.format?.format_name?.split(',');
  if (names?.includes('matroska') && names.includes('webm')) {
    signal?.throwIfAborted();
    probe.matroskaDocType = await readMatroskaDocType(filePath);
  }
  return probe;
}

const MAX_TAIL_PACKETS = 1024;
const TIMESTAMP_TOLERANCE = 0.5;

type Packet = {
  stream_index: number;
  pts_time?: string;
  duration_time?: string;
  flags?: string;
};

// A fast-start MP4 can have a complete sample table and only half its data.
// Seek near the end of the local media, independent of provider estimates.
export async function assertReadableTail(
  ffprobePath: string,
  filePath: string,
  probe: MediaProbeResult,
  signal?: AbortSignal
): Promise<void> {
  const names = probe.format?.format_name?.split(',');
  const iso = names?.includes('mov') || names?.includes('mp4');
  if (!iso && !names?.includes('matroska') && !names?.includes('webm')) return;
  const tracks = probe.streams.filter((s) => s.codec_type === 'video' || s.codec_type === 'audio');
  const trackEnd = tracks.reduce((end, stream) => {
    const duration = Number(stream.duration);
    return duration > 0 && Number.isFinite(duration)
      ? Math.max(end, (Number(stream.start_time) || 0) + duration)
      : end;
  }, 0);
  const end =
    trackEnd > 0
      ? trackEnd
      : (Number(probe.format?.start_time) || 0) + Number(probe.format?.duration);
  if (!Number.isFinite(end) || end <= 0) return;

  const result = await captureProcess(
    ffprobePath,
    [
      '-v',
      'error',
      '-print_format',
      'json',
      // ISO sample tables allow a bounded non-keyframe seek even with a long GOP.
      ...(iso ? ['-seek2any', '1'] : []),
      '-read_intervals',
      `${Math.max(0, end - 2)}%+#${MAX_TAIL_PACKETS}`,
      '-show_entries',
      'packet=stream_index,pts_time,duration_time,flags',
      filePath
    ],
    { signal, ...PROBE_CAPTURE_LIMITS }
  );
  if (result.exitCode !== 0 || /partial file|file ended prematurely/i.test(result.stderr)) {
    throw new Error('The end of the downloaded media is unreadable.');
  }
  const { packets } = JSON.parse(result.stdout) as { packets?: Packet[] };
  if (!Array.isArray(packets)) throw new Error('FFprobe returned an unexpected packet response.');
  const media = packets.filter((packet) => tracks.some((s) => s.index === packet.stream_index));
  if (media.some((packet) => packet.flags?.includes('C'))) {
    throw new Error('The downloaded media contains a corrupt packet.');
  }
  // A packet limit, absent timestamps or an imprecise container duration alone
  // cannot establish an early EOF. Compare only a declared, indexed media end.
  if (!iso || packets.length >= MAX_TAIL_PACKETS || !trackEnd) return;
  const ends = media
    .map((p) => Number(p.pts_time) + (Number(p.duration_time) || 0))
    .filter(Number.isFinite);
  if (!media.length || (ends.length && Math.max(...ends) + TIMESTAMP_TOLERANCE < trackEnd)) {
    throw new Error('The downloaded media ended before its declared duration.');
  }
}

// Compare the mapped tracks individually. The original video can legitimately
// outlast its audio, and only the requested interval should survive a trim.
export function assertProcessedDuration(
  source: MediaProbeResult,
  output: MediaProbeResult,
  trim: NormalizedTrimRange | null
): void {
  for (const kind of ['video', 'audio']) {
    const input = source.streams.find((s) => s.codec_type === kind);
    const result = output.streams.find((s) => s.codec_type === kind);
    if (!input || !result) continue;
    const duration = Number(input.duration);
    const actual = Number(result.duration ?? output.format?.duration);
    if (!Number.isFinite(duration) || !Number.isFinite(actual)) continue;
    const offset = (Number(input.start_time) || 0) - (Number(source.format?.start_time) || 0);
    const expected = trim
      ? Math.min(trim.endSeconds, offset + duration) - Math.max(trim.startSeconds, offset)
      : duration;
    if (actual + TIMESTAMP_TOLERANCE < expected) {
      throw new Error(`Processed ${kind} ended before the expected duration.`);
    }
  }
}
