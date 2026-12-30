// Redact complete rows before disk and live IPC. Also filter legacy logs on
// read and copy since they predate the writer's privacy boundary.
export const MAX_LOG_ROW_BYTES = 512 * 1024;

export function redactDiagnostic(line: string): string {
  if (!line) return '';
  if (/^\s*\{/.test(line)) return '[metadata omitted]';
  return line
    .replace(/\b(?:https?|ftp):\/\/[^\s<>"]+/gi, '[URL]')
    .replace(
      /\b(?:authorization|proxy-authorization|set-cookie|cookie|password|token|signature|api[_-]?key)\s*[:=]\s*[^\r\n]*/gi,
      '[credential omitted]'
    )
    .replace(
      /(?:[a-z]:[\\/]|\\\\[^\\\s]+\\|\/(?:Users|home|tmp|private|var|mnt|Volumes)\/)[^\r\n]*/gi,
      '[path]'
    );
}

export function redactLog(content: string): string {
  return content.replace(/[^\r\n]+/g, (line) =>
    Buffer.byteLength(line) > MAX_LOG_ROW_BYTES
      ? '[oversize log row omitted]'
      : redactDiagnostic(line)
  );
}
