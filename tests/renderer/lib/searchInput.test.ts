import { describe, expect, it } from 'vitest';
import {
  classifyInput,
  getSearchShortcut,
  linkLogo,
  pastedLink
} from '@renderer/v2/lib/searchInput';

describe('V2 URL bar input', () => {
  it.each(['song', 'piano lessons', '3.5', 'U2', 'Ludwig van Beethoven', '月光曲'])(
    'recognizes %s as keywords',
    (input) => {
      expect(classifyInput(input)).toBe('query');
      expect(pastedLink(input)).toBeUndefined();
    }
  );
  it.each([
    'https://www.youtube.com/watch?v=abc123DEF45',
    'youtu.be/abc123DEF45',
    'www.tiktok.com/@artist/video/123',
    'https://example.org:8080/foo?id=12#part',
    'https://www.dailymotion.com/video/x123',
    'music.youtube.com/watch?v=abc123DEF45',
    '192.0.2.1/media'
  ])('routes %s to link handling', (input) => {
    expect(classifyInput(input)).toBe('url');
    expect(pastedLink('  ' + input + '  ')).toBe(input);
  });
  it('extracts one link from a shared message and leaves partial or unsupported URLs out of search', () => {
    expect(pastedLink('Play this https://vimeo.com/1234 now')).toBe('https://vimeo.com/1234');
    expect(pastedLink('https://vimeo.com/1234 and https://example.org')).toBe(
      'https://vimeo.com/1234'
    );
    expect(classifyInput('   ')).toBe('empty');
    for (const text of [
      '@yt',
      'www.',
      'https:/',
      'https://',
      'ftp://example.org',
      'https://localhost/',
      'link https://vimeo.com'
    ]) {
      expect(classifyInput(text)).toBe('incomplete');
    }
  });
  it('switches only on a supported prefix followed by whitespace', () => {
    expect(getSearchShortcut('@yt ')).toEqual({ provider: 'youtube', query: '' });
    expect(getSearchShortcut('@MUSIC   Piano')).toEqual({
      provider: 'youtubeMusic',
      query: 'Piano'
    });
    expect(getSearchShortcut('@sc tunes')).toEqual({ provider: 'soundcloud', query: 'tunes' });
    expect(getSearchShortcut('@sci fi')).toBeUndefined();
    expect(getSearchShortcut('song @yt ')).toBeUndefined();
  });
  it('identifies platforms by domain and falls back for unknown sites', () => {
    expect(linkLogo('music.youtube.com/watch?v=abc123DEF45')).toBe('youtubeMusic');
    expect(linkLogo('https://m.youtube.com/watch?v=abc123DEF45')).toBe('youtube');
    expect(linkLogo('https://youtu.be/abc123DEF45')).toBe('youtube');
    expect(linkLogo('https://soundcloud.com/artist/track')).toBe('soundcloud');
    expect(linkLogo('https://vm.tiktok.com/123')).toBe('tiktok');
    expect(linkLogo('https://notyoutube.com/youtube.com')).toBeUndefined();
    expect(linkLogo('https://youtube.com.example.org/')).toBeUndefined();
  });
});
