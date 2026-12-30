import { it, expect, vi } from 'vitest';
import { createExportSettingsSaveBuffer } from '@renderer/lib/exportSettingsSaveBuffer';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { IpcResult } from '@shared/types';

it('submits immediately, waits for the current edit and ignores stale failures', async () => {
  let first!: (value: IpcResult<null>) => void;
  let last!: (value: IpcResult<null>) => void;
  const send = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        first = resolve;
      })
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        last = resolve;
      })
    );
  const failed = vi.fn();
  const buffer = createExportSettingsSaveBuffer(send, failed);
  const a = buffer.save('id', DEFAULT_EXPORT_SETTINGS);
  const b = buffer.save('id', { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'mp3' });
  expect(send).toHaveBeenCalledTimes(2);
  const completed = vi.fn();
  const flushed = buffer.flush().then(completed);
  first({ ok: false, error: { code: 'UNKNOWN', message: 'stale' } });
  await a;
  expect(failed).not.toHaveBeenCalled();
  expect(completed).not.toHaveBeenCalled();
  expect(buffer.current('id')?.outputFormat).toBe('mp3');
  last({ ok: true, data: null });
  await Promise.all([b, flushed]);
  expect(completed).toHaveBeenCalledOnce();
  expect(completed).toHaveBeenCalledWith(true);
  expect(buffer.current('id')).toBeUndefined();
});

it('reports a second row failing while the first is still saving', async () => {
  const first = Promise.withResolvers<IpcResult<null>>();
  const send = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid edit.' }
    });
  const buffer = createExportSettingsSaveBuffer(send, vi.fn());
  const edit = buffer.save('first', DEFAULT_EXPORT_SETTINGS);
  const waiting = buffer.flush();
  await buffer.save('second', DEFAULT_EXPORT_SETTINGS);
  first.resolve({ ok: true, data: null });
  await edit;
  expect(await waiting).toBe(false);
  expect(await buffer.flush()).toBe(true);
});
