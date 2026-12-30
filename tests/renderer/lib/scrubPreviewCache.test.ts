import { expect, it } from 'vitest';
import { rememberSprite } from '@renderer/lib/scrubPreviewCache';

it('retains at most three recent sprites after seeking across many fragments', () => {
  let sprites: ReadonlyMap<string, string> = new Map();
  for (let i = 0; i < 1000; i += 1) {
    sprites = rememberSprite(sprites, String(i), `data:image/png;base64,${i}`);
  }
  expect([...sprites.keys()]).toEqual(['999', '998', '997']);
  expect(rememberSprite(sprites, '998', 'updated').get('998')).toBe('updated');
  expect(sprites.get('998')).not.toBe('updated');
});

it('releases old data when a single large preview is needed', () => {
  const large = 'x'.repeat(4 * 1024 * 1024 + 1);
  const sprites = rememberSprite(new Map([['old', 'old']]), 'large', large);
  expect([...sprites.keys()]).toEqual(['large']);
  expect([...rememberSprite(sprites, 'next', 'next').keys()]).toEqual(['next']);
});
