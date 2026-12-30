import { accessSync, constants } from 'fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BinaryMissingError, BinaryService } from '@main/services/binaryService';

vi.mock('electron', () => ({ app: { getAppPath: () => '/bundle', isPackaged: false } }));
vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  existsSync: () => true,
  accessSync: vi.fn(),
  chmodSync() {
    throw Object.assign(new Error('Read-only filesystem'), { code: 'EROFS' });
  }
}));

const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  vi.resetAllMocks();
});

describe('BinaryService on read-only installations', () => {
  it.each(['linux', 'darwin'])('only checks execute permission for each binary on %s', (target) => {
    Object.defineProperty(process, 'platform', { value: target });
    const service = new BinaryService();
    const paths = service.getPaths();
    for (const path of Object.values(paths))
      expect(accessSync).toHaveBeenCalledWith(path, constants.X_OK);
    service.setDownloaderResolver(() => '/local/engine');
    expect(service.getPaths().ytdlp).toBe('/local/engine');
    expect(accessSync).toHaveBeenCalledWith('/local/engine', constants.X_OK);
  });
  it('distinguishes a missing engine from one lacking permission', () => {
    const service = new BinaryService();
    vi.mocked(accessSync)
      .mockImplementationOnce(() => {
        throw Object.assign(new Error(), { code: 'ENOENT' });
      })
      .mockImplementationOnce(() => {
        throw Object.assign(new Error(), { code: 'EACCES' });
      });
    expect(() => service.getPaths()).toThrow(BinaryMissingError);
    expect(() => service.getPaths()).toThrow(/yt-dlp is not executable/);
  });
});
