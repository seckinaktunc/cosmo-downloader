import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  captureProcess,
  getProcessTreeKillCommand,
  killProcessTree,
  spawnProcess
} from '@main/utils/process';

describe('bounded subprocess capture', () => {
  it('decodes split UTF-8 at the exact byte limit and preserves complete diagnostics', async () => {
    const script = [
      "const bytes=Buffer.from('音🎧')",
      'process.stdout.write(bytes.subarray(0,2))',
      "process.stderr.write('token='+'PRIVATE'.repeat(10000))",
      "setTimeout(()=>{process.stdout.write(bytes.subarray(2));process.stderr.write('\\nDone 音\\n')}, 10)"
    ].join(';');
    const streamed: string[] = [];
    const result = await captureProcess(process.execPath, ['-e', script], {
      maxStdoutBytes: 7,
      stderrTailBytes: 64,
      onStderr: (chunk) => streamed.push(chunk)
    });
    expect(result).toEqual({ exitCode: 0, stdout: '音🎧', stderr: 'Done 音\n' });
    expect(streamed.join('')).toHaveLength(70014);
  });

  it('drops a truncated row entirely and never exposes the suffix of a long secret', async () => {
    const result = await captureProcess(
      process.execPath,
      ['-e', "process.stderr.write('token=PRIVATE')"],
      { stderrTailBytes: 7 }
    );
    expect(result.stderr).toBe('');
  });

  it.each(['overflow', 'abort'])('waits for the child to close on %s', async (scenario) => {
    const controller = new AbortController();
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-capture-'));
    const script = [
      "require('node:fs').writeFileSync('pid',String(process.pid),{flag:'wx'})",
      scenario === 'abort' ? "console.log('ready')" : "process.stdout.write('音'.repeat(20))",
      'setTimeout(()=>process.exit(1), 15000)'
    ].join(';');
    try {
      const result = captureProcess(process.execPath, ['-e', script], {
        cwd: directory,
        maxStdoutBytes: 40,
        signal: controller.signal,
        onStdout: () => {
          if (scenario === 'abort') controller.abort(new Error('Cancelled'));
        }
      });
      await expect(result).rejects.toThrow(scenario === 'abort' ? 'Cancelled' : 'size limit');
      const pid = Number(readFileSync(join(directory, 'pid'), 'utf8'));
      expect(pid).toBeGreaterThan(0);
      expect(() => process.kill(pid, 0)).toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

it.runIf(process.platform !== 'win32')(
  'closes a resistant detached group while an independent worker stays alive',
  async () => {
    // The descendant keeps the original pipes open until it exits. Both processes
    // have backstop exits so even a broken signal implementation leaves no daemon.
    const resist =
      "process.on('SIGTERM',()=>{});setTimeout(()=>{require('node:fs').writeSync(1,'expired');process.exit(3)},8000);";
    const descendant = resist + "console.log('ready')";
    const root =
      resist +
      `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'inherit'})`;
    const group = spawnProcess(process.execPath, ['-e', root], { detached: true });
    const other = spawnProcess(process.execPath, ['-e', 'setTimeout(()=>process.exit(4),10000)']);
    const closed = once(group, 'close');
    const otherClosed = once(other, 'close');
    let transcript = '';
    group.stdout.on('data', (chunk) => {
      transcript += String(chunk);
    });
    try {
      const ready = await Promise.race([once(group.stdout, 'data'), closed.then(() => [])]);
      expect(String(ready[0]).trim()).toBe('ready');
      killProcessTree(group);
      await expect(closed).resolves.toEqual([null, 'SIGKILL']);
      expect(transcript.trim()).toBe('ready');
      expect(other.exitCode).toBeNull();
      expect(other.signalCode).toBeNull();
    } finally {
      if (group.exitCode === null && group.signalCode === null) killProcessTree(group);
      if (other.exitCode === null && other.signalCode === null) other.kill('SIGKILL');
      await Promise.allSettled([closed, otherClosed]);
    }
  },
  12000
);

describe('getProcessTreeKillCommand', () => {
  it('uses taskkill for Windows process trees', () => {
    expect(getProcessTreeKillCommand('win32', 1234)).toEqual({
      command: 'taskkill',
      args: ['/pid', '1234', '/t', '/f']
    });
  });

  it('uses process groups directly on Unix-like platforms', () => {
    expect(getProcessTreeKillCommand('linux', 1234)).toBeNull();
    expect(getProcessTreeKillCommand('darwin', 1234)).toBeNull();
  });
});
