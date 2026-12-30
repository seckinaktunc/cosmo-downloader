import { sameExportOptions, type ExportOptions } from './exportPreferences';

type BuiltInPreset = { id: string; settings: ExportOptions };

const presetDefaults = {
  resolution: 'auto',
  videoCodec: 'auto',
  audioCodec: 'auto',
  videoBitrate: 'auto',
  audioBitrate: 'auto',
  frameRate: 'auto'
} as const;

const shareable = {
  ...presetDefaults,
  outputFormat: 'mp4',
  resolution: 720,
  videoCodec: 'h264',
  audioCodec: 'aac',
  videoBitrate: 4,
  audioBitrate: 128,
  frameRate: 30
} as const satisfies ExportOptions;

// Persisted exports and the preset menu identify a preset by its exact options.
export function isSmallShareable(settings: ExportOptions): settings is typeof shareable {
  return sameExportOptions(shareable, settings);
}

export const videoPresets: BuiltInPreset[] = [
  {
    id: 'everyday-video',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp4',
      resolution: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac'
    }
  },
  {
    id: 'small-shareable',
    settings: shareable
  },
  {
    id: 'big-screen',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp4',
      resolution: 2160,
      videoCodec: 'h264',
      audioCodec: 'aac'
    }
  },
  {
    id: 'ready-to-edit',
    settings: {
      ...presetDefaults,
      outputFormat: 'mov',
      videoCodec: 'prores',
      audioCodec: 'aac'
    }
  }
];

export const audioPresets: BuiltInPreset[] = [
  {
    id: 'everyday-listening',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp3',
      audioBitrate: 256
    }
  },
  {
    id: 'high-quality-music',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp3',
      audioBitrate: 320
    }
  },
  {
    id: 'voice-podcasts',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp3',
      audioBitrate: 128
    }
  },
  {
    id: 'audio-editing',
    settings: {
      ...presetDefaults,
      outputFormat: 'wav'
    }
  }
];
