import { describe, expect, it } from 'vitest';
import {
  createYtdlpProgressParser,
  parseFfmpegProgressChunk,
  parseProgressNumber,
  parseYtdlpProgressLine
} from '@main/services/progressParser';

describe('progress parser', () => {
  it.each(['', 'NA', 'None', '0.0%', '  %'])(
    'preserves bytes without inventing a fraction for %s',
    (raw) => {
      const parse = createYtdlpProgressParser();
      expect(parse(`cosmo-download|${raw}|3KB/s|NA|100|NA|v`)).toMatchObject({
        percentage: undefined,
        speed: '3KB/s',
        downloadedBytes: 100,
        totalBytes: undefined
      });
      expect(parse('cosmo-download|12%|3KB/s|NA|120|NA|v')?.percentage).toBe(12);
      expect(parse('cosmo-download|100%|NA|00:00|1024|NA|v')?.percentage).toBe(100);
    }
  );

  it('preserves a measured zero and uses byte counts if a total is available', () => {
    const parse = createYtdlpProgressParser();
    expect(parse('cosmo-download|0.0%|NA|NA|1|100000|v')?.percentage).toBe(0);
    expect(parse('cosmo-download|NA|NA|NA|25000|100000|v')?.percentage).toBe(25);
  });

  it('keeps the aggregate unknown during an unbounded stream and uses available format sizes', () => {
    const parse = createYtdlpProgressParser();
    parse('cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a"}]');
    expect(parse('cosmo-download|100%|NA|NA|300|300|v')?.percentage).toBe(50);
    expect(parse('cosmo-download|0%|2KB/s|NA|25|NA|a')).toMatchObject({
      percentage: undefined,
      downloadedBytes: 325,
      eta: undefined
    });
    expect(parse('cosmo-download|100%|NA|00:00|100|100|a')?.percentage).toBe(100);
    parse('cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a","filesize":100}]');
    expect(parse('cosmo-download|NA|2KB/s|NA|150|NA|v')?.percentage).toBe(37.5);
  });

  it('estimates processing time from the speed and media time of the same FFmpeg record', () => {
    const start = parseFfmpegProgressChunk('', 'out_time_ms=5000000\r\nspe', 20);
    expect(start.progress).toBeUndefined();
    const next = parseFfmpegProgressChunk(start.buffer, 'ed= 2.0x\r\nprogress=continue\r\n', 20);
    expect(next.progress).toEqual({ percentage: 25, eta: '0:08' });
    const stalled = parseFfmpegProgressChunk(
      '',
      'out_time_ms=7000000\nspeed=0x\nprogress=continue\n',
      20
    );
    expect(stalled.progress).toEqual({ percentage: 35, eta: undefined });
  });

  it('parses prefixed yt-dlp progress lines', () => {
    expect(parseYtdlpProgressLine('cosmo-download| 42.4%|1.2MiB/s|00:03|1048576|2097152')).toEqual({
      percentage: 42.4,
      speed: '1.2MiB/s',
      eta: '00:03',
      downloadedBytes: 1048576,
      totalBytes: 2097152
    });
  });

  it('parses bare pipe yt-dlp progress lines defensively', () => {
    expect(parseYtdlpProgressLine('  1.1%|  12.11MiB/s|00:00|31744|2848208')).toEqual({
      percentage: 1.1,
      speed: '12.11MiB/s',
      eta: '00:00',
      downloadedBytes: 31744,
      totalBytes: 2848208
    });
  });

  it('ignores invalid progress lines', () => {
    expect(parseYtdlpProgressLine('[download] Destination: file.mp4')).toBeNull();
  });

  it('keeps the highest percentage per job while still publishing new speed and ETA', () => {
    const parse = createYtdlpProgressParser();
    const line = (value: number): string =>
      `cosmo-download|${value}%|2MB/s|00:04|${value}|100|video`;
    expect([55, 56, 55, 57, 56].map((percent) => parse(line(percent))?.percentage)).toEqual([
      55, 56, 56, 57, 57
    ]);
    expect(parse('cosmo-download|54%|3MB/s|00:03|54|100|video')).toMatchObject({
      percentage: 57,
      downloadedBytes: 57,
      speed: '3MB/s',
      eta: '00:03'
    });
    expect(createYtdlpProgressParser()(line(1))?.percentage).toBe(1);
  });

  it('counts selected video and audio streams together, including out-of-order readings', () => {
    const parse = createYtdlpProgressParser();
    expect(
      parse(
        'cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a","filesize_approx":100}]'
      )
    ).toBeNull();
    expect(parse('cosmo-download|50%|NA|NA|150|300|v')).toMatchObject({
      percentage: 37.5,
      totalBytes: 400
    });
    expect(parse('cosmo-download|100%|NA|NA|300|300|v')?.percentage).toBe(75);
    expect(parse('cosmo-download|20%|NA|NA|20|100|a')).toMatchObject({
      percentage: 80,
      downloadedBytes: 320,
      totalBytes: 400
    });
    expect(parse('cosmo-download|98%|NA|NA|294|300|v')?.percentage).toBe(80);
    expect(parse('cosmo-download|100%|NA|NA|100|100|a')?.percentage).toBe(100);
  });

  it('keeps equal shares if size metadata is incomplete and handles merged format fallbacks', () => {
    const parse = createYtdlpProgressParser();
    parse('cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a"}]');
    expect(parse('cosmo-download|100%|NA|NA|300|300|v')?.percentage).toBe(50);
    expect(parse('cosmo-download|50%|NA|NA|5|10|a')?.percentage).toBe(75);
    for (const info of ['[]', 'NA', '[null]']) {
      const merged = createYtdlpProgressParser();
      merged('cosmo-formats|' + info);
      expect(merged('cosmo-download|56%|NA|NA|56|100|mp4')?.percentage).toBe(56);
    }
  });

  it('uses all remaining bytes at stream handoff rather than the finished stream ETA', () => {
    const parse = createYtdlpProgressParser();
    parse('cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a","filesize":100}]');
    expect(parse('cosmo-download|100%|20B/s|00:00|300|300|v|20')).toMatchObject({
      percentage: 75,
      eta: '0:05'
    });
    expect(parse('cosmo-download|100%|NA|00:00|300|300|v|NA')?.eta).toBeUndefined();
    expect(parse('cosmo-download|20%|10B/s|00:00|20|100|a|10')?.eta).toBe('0:08');
    expect(parse('cosmo-download|100%|NA|00:00|100|100|a|NA')?.eta).toBe('00:00');
    parse('cosmo-formats|[{"format_id":"v"},{"format_id":"a"}]');
    expect(parse('cosmo-download|100%|20B/s|00:00|300|300|v|20')?.eta).toBeUndefined();
  });

  it('holds transfer progress when a stream stalls, retries and resumes', () => {
    const parse = createYtdlpProgressParser();
    parse('cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a","filesize":100}]');
    const resumed = [
      'cosmo-download|100%|20B/s|00:00|300|300|v|20',
      'cosmo-download|20%|10B/s|00:08|20|100|a|10',
      'cosmo-download|20%|0B/s|00:00|20|100|a|0',
      'cosmo-download|0%|NA|NA|0|100|a|NA',
      'cosmo-download|40%|30B/s|00:02|40|100|a|30',
      'cosmo-download|100%|NA|00:00|100|100|a|NA'
    ].map((line) => parse(line));
    expect(resumed.map((r) => r?.percentage)).toEqual([75, 80, 80, 80, 85, 100]);
    expect(resumed.map((r) => r?.downloadedBytes)).toEqual([300, 320, 320, 320, 340, 400]);
    expect(resumed.map((r) => r?.eta)).toEqual([
      '0:05',
      '0:08',
      undefined,
      undefined,
      '0:02',
      '00:00'
    ]);
  });

  it('clamps parsed percentages', () => {
    expect(parseProgressNumber('140%')).toBe(100);
    expect(parseProgressNumber('-1%')).toBe(0);
  });

  it('buffers split ffmpeg progress lines', () => {
    const first = parseFfmpegProgressChunk('', 'out_time_ms=250000', 10);
    expect(first.progress).toBeUndefined();
    const second = parseFfmpegProgressChunk(first.buffer, '0\nprogress=continue\n', 10);
    expect(second.progress?.percentage).toBe(25);
    expect(second.buffer).toBe('');
  });

  it('uses the supplied processing duration for ffmpeg progress', () => {
    const parsed = parseFfmpegProgressChunk('', 'out_time_ms=5000000\nprogress=continue\n', 20);

    expect(parsed.progress?.percentage).toBe(25);
  });
});
