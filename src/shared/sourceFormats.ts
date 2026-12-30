import type { ExportSettings, VideoFormat, VideoMetadata } from './types';
import { isSmallShareable } from './exportPresets';

type VideoSelection = Pick<ExportSettings, 'resolution' | 'frameRate'>;

export function isVideoFormat(format: VideoFormat): boolean {
  return (
    format.videoCodec !== 'none' && format.extension !== 'mhtml' && format.protocol !== 'mhtml'
  );
}

function uniqueSorted(values: Array<number | undefined>): number[] {
  const valid = values.filter(
    (value): value is number => value != null && Number.isFinite(value) && value > 0
  );
  return [...new Set(valid)].sort((a, b) => a - b);
}

export function sourceHeights(metadata: VideoMetadata): number[] {
  const heights = (metadata.formats ?? []).filter(isVideoFormat).map((format) => format.height);
  const sizes = uniqueSorted(heights).filter(Number.isSafeInteger);
  return sizes.length ? sizes : uniqueSorted([metadata.maxResolution]).filter(Number.isSafeInteger);
}

export function sourceFrameRates(
  metadata: VideoMetadata,
  resolution: VideoSelection['resolution']
): number[] {
  const videos = (metadata.formats ?? []).filter(isVideoFormat);
  // Summary-only records don't have per-stream heights. Never mix rates across known heights.
  if (resolution !== 'auto' && videos.some((format) => format.height)) {
    return uniqueSorted(
      videos.filter((format) => format.height === resolution).map((format) => format.fps)
    );
  }
  const rates = uniqueSorted(videos.map((format) => format.fps));
  return rates.length ? rates : uniqueSorted(metadata.fpsOptions ?? []);
}

export function resolveVideoSelection(
  metadata: VideoMetadata,
  settings: ExportSettings
): VideoSelection {
  // Keep output limits intact on previews and playlist entries. The extractor
  // may only have a larger source, or no resolution information at all.
  if (isSmallShareable(settings)) {
    return { resolution: settings.resolution, frameRate: settings.frameRate };
  }
  return resolveSourceSelection(metadata, settings);
}

export function resolveSourceSelection(
  metadata: VideoMetadata,
  { resolution, frameRate }: VideoSelection
): VideoSelection {
  if (resolution !== 'auto') {
    const target = resolution;
    const heights = sourceHeights(metadata);
    resolution = heights.filter((height) => height <= target).at(-1) ?? heights[0] ?? 'auto';
  }
  if (frameRate !== 'auto' && !sourceFrameRates(metadata, resolution).includes(frameRate)) {
    frameRate = 'auto';
  }
  return { resolution, frameRate };
}

export function selectVideoStreams(
  metadata: VideoMetadata,
  { resolution, frameRate }: VideoSelection
): { formats: VideoFormat[]; exactHeight: boolean; rateMode: 'source' | 'convert' | 'auto' } {
  const exactHeight = resolution !== 'auto' && sourceHeights(metadata).includes(resolution);
  const formats = (metadata.formats ?? []).filter((format) => {
    if (!isVideoFormat(format)) return false;
    if (exactHeight) return format.height === resolution;
    return resolution === 'auto' || (format.height ?? 0) <= resolution;
  });
  if (frameRate === 'auto') return { formats, exactHeight, rateMode: 'auto' };

  const rates = sourceFrameRates(metadata, resolution);
  if (rates.includes(frameRate)) {
    return {
      formats: formats.filter((format) => format.fps === frameRate),
      exactHeight,
      rateMode: 'source'
    };
  }
  // Legacy exports may target a lower FPS. Never raise a known source rate by repeating frames.
  const available = rates.length ? rates : uniqueSorted(formats.map((format) => format.fps));
  const convert = !available.length || available.some((rate) => rate > frameRate);
  return { formats, exactHeight, rateMode: convert ? 'convert' : 'auto' };
}
