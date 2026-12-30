import {
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStagingDirectory,
  finalizedSource,
  publishOutput
} from '@main/services/downloadFiles';

vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  return { ...fs, linkSync: vi.fn(fs.linkSync), renameSync: vi.fn(fs.renameSync) };
});

let directory: string;
let output: string;
let destination: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-publication-'));
  destination = join(directory, 'Result.mp4');
  output = join(createStagingDirectory(destination), 'source.mp4');
  writeFileSync(output, 'complete');
});
afterEach(() => {
  vi.resetAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

function disableLinks(): void {
  vi.mocked(linkSync).mockImplementationOnce(() => {
    throw Object.assign(new Error('Links not supported'), { code: 'ENOTSUP' });
  });
}

describe('media publication', () => {
  it('ignores paths outside the current staging directory', () => {
    const external = join(directory, 'source.mp4');
    writeFileSync(external, 'unrelated');
    expect(() =>
      finalizedSource(createStagingDirectory(destination), JSON.stringify(external))
    ).toThrow(/Unexpected/);
  });
  it.each([true, false])('preserves existing media with hardlink support %s', (supported) => {
    if (!supported) disableLinks();
    writeFileSync(destination, 'existing');
    expect(() => publishOutput(output, destination)).toThrow();
    expect(readFileSync(destination, 'utf8')).toBe('existing');
  });
  it('publishes a same-drive file on a volume lacking hardlinks', () => {
    disableLinks();
    publishOutput(output, destination);
    expect(readFileSync(destination, 'utf8')).toBe('complete');
    expect(existsSync(output)).toBe(false);
  });
  it('removes its empty reservation on disk-full failure', () => {
    disableLinks();
    vi.mocked(renameSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' });
    });
    expect(() => publishOutput(output, destination)).toThrow(/Disk full/);
    expect(existsSync(destination)).toBe(false);
  });
});
