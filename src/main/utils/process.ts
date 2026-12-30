import { ChildProcessWithoutNullStreams, spawn } from 'child_process';

export type SpawnCaptureResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

const GROUP_GRACE_MS = 2_000;
const ownedGroups = new WeakMap<ChildProcessWithoutNullStreams, () => void>();

function trackGroup(child: ChildProcessWithoutNullStreams, pid: number): void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const finished = (): void => {
    stopped = true;
    clearTimeout(timer);
    child.off('exit', finished);
    child.off('close', finished);
  };
  // Pipes may remain open after exit. Never signal a group by an old PID
  // once the leader has exited, even if close has not fired yet.
  child.once('exit', finished);
  child.once('close', finished);
  function signalGroup(signal: NodeJS.Signals): void {
    if (stopped || child.pid !== pid || child.exitCode !== null || child.signalCode !== null)
      return;
    try {
      process.kill(-pid, signal);
    } catch {
      child.kill(signal);
    }
  }
  ownedGroups.set(child, () => {
    if (timer || stopped) return;
    timer = setTimeout(() => signalGroup('SIGKILL'), GROUP_GRACE_MS);
    timer.unref();
    signalGroup('SIGTERM');
  });
}

export function spawnProcess(
  command: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    detached?: boolean;
  }
): ChildProcessWithoutNullStreams {
  const child = spawn(command, args, {
    cwd: options?.cwd,
    env: { ...process.env, ...options?.env },
    detached: options?.detached,
    windowsHide: true
  });
  if (process.platform !== 'win32' && options?.detached && child.pid && child.pid > 1)
    trackGroup(child, child.pid);
  return child;
}

export type ProcessTreeKillCommand = {
  command: string;
  args: string[];
};

export function getProcessTreeKillCommand(
  platform: NodeJS.Platform,
  pid: number
): ProcessTreeKillCommand | null {
  if (platform === 'win32') {
    return {
      command: 'taskkill',
      args: ['/pid', String(pid), '/t', '/f']
    };
  }

  return null;
}

export function killProcessTree(child: ChildProcessWithoutNullStreams): void {
  const pid = child.pid;
  if (pid == null) {
    child.kill('SIGTERM');
    return;
  }

  const command = getProcessTreeKillCommand(process.platform, pid);
  if (command) {
    const killer = spawn(command.command, command.args, { windowsHide: true });
    killer.on('error', () => {
      child.kill('SIGTERM');
    });
    killer.on('close', (exitCode) => {
      if (exitCode !== 0) {
        child.kill('SIGTERM');
      }
    });
    return;
  }

  const stopGroup = ownedGroups.get(child);
  if (stopGroup) stopGroup();
  else child.kill('SIGTERM');
}

// Retain only the diagnostic suffix. Never pass the first partial row to
// redaction, since it could have lost a URL prefix or credential field name.
class DiagnosticTail {
  private readonly bytes: Buffer;
  private written = 0;

  constructor(limit: number) {
    this.bytes = Buffer.alloc(limit);
  }

  append(text: string): void {
    const chunk = Buffer.from(text);
    const limit = this.bytes.length;
    if (!limit) return;
    this.written += chunk.length;
    const start = Math.max(0, chunk.length - limit);
    const offset = (this.written - chunk.length + start) % limit;
    const copied = chunk.copy(this.bytes, offset, start);
    if (start + copied < chunk.length) chunk.copy(this.bytes, 0, start + copied);
  }

  text(): string {
    if (this.written <= this.bytes.length) return this.bytes.toString('utf8', 0, this.written);
    const index = this.written % this.bytes.length;
    const suffix = Buffer.concat([this.bytes.subarray(index), this.bytes.subarray(0, index)]);
    const newline = suffix.indexOf(10);
    return newline === -1 ? '' : suffix.toString('utf8', newline + 1);
  }
}

export function captureProcess(
  command: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    maxStdoutBytes?: number;
    stderrTailBytes?: number;
    onStdout?: (chunk: string) => void;
    onStderr?: (chunk: string) => void;
  }
): Promise<SpawnCaptureResult> {
  return new Promise((resolve, reject) => {
    options?.signal?.throwIfAborted();
    const tail =
      options?.stderrTailBytes !== undefined
        ? new DiagnosticTail(options.stderrTailBytes)
        : undefined;
    const child = spawnProcess(command, args, {
      cwd: options?.cwd,
      env: options?.env,
      detached: process.platform !== 'win32'
    });
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let overflow = false;
    const abort = (): void => {
      if (!overflow) killProcessTree(child);
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (overflow || options?.signal?.aborted) return;
      if (options?.maxStdoutBytes !== undefined) {
        stdoutBytes += Buffer.byteLength(chunk);
        if (stdoutBytes > options.maxStdoutBytes) {
          overflow = true;
          stdout = '';
          killProcessTree(child);
          return;
        }
      }
      stdout += chunk;
      options?.onStdout?.(chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      if (overflow || options?.signal?.aborted) return;
      if (tail) tail.append(chunk);
      else stderr += chunk;
      options?.onStderr?.(chunk);
    });
    options?.signal?.addEventListener('abort', abort, { once: true });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      options?.signal?.removeEventListener('abort', abort);
      if (options?.signal?.aborted) {
        reject(options.signal.reason);
        return;
      }
      if (overflow) {
        reject(new Error('Extractor output exceeds the size limit. Try a smaller selection.'));
        return;
      }
      resolve({ stdout, stderr: tail?.text() ?? stderr, exitCode });
    });
  });
}
