import { stripVTControlCharacters } from 'node:util';

// Redact complete rows before disk and live IPC. Also filter legacy logs on
// read and copy since they predate the writer's privacy boundary.
export const MAX_LOG_ROW_BYTES = 512 * 1024;
// Every rule below needs a field delimiter, path separator or JSON object.
const DIAGNOSTIC_MARKER = /[:=/\\{]/;

export function redactDiagnostic(line: string): string {
  if (!line) return '';
  if (line.includes('\u001b')) line = stripVTControlCharacters(line);
  if (!DIAGNOSTIC_MARKER.test(line)) return line;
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

// Keep each pipe's partial row separate. Interleaved stdout/stderr writes
// otherwise split credentials into fragments that no longer match redaction.
export function processRows(onRow: (row: string) => void): (chunk?: string) => void {
  let pending = '';
  let oversized = false;
  return (chunk) => {
    const final = chunk === undefined;
    const parts = (chunk ?? '').split(/\r?\n/);
    for (const [index, part] of parts.entries()) {
      if (!oversized) {
        if (pending.length + part.length > 65536) oversized = true;
        else pending += part;
      }
      if (index === parts.length - 1 && (!final || (!pending && !oversized))) break;
      onRow(oversized ? '[oversize log row omitted]' : pending.replace(/\r$/, ''));
      pending = '';
      oversized = false;
    }
  };
}

export function redactLog(content: string): string {
  if (
    !content.includes('\u001b') &&
    !DIAGNOSTIC_MARKER.test(content) &&
    Buffer.byteLength(content) <= MAX_LOG_ROW_BYTES
  )
    return content;
  return content.replace(/[^\r\n]+/g, (line) =>
    Buffer.byteLength(line) > MAX_LOG_ROW_BYTES
      ? '[oversize log row omitted]'
      : redactDiagnostic(line)
  );
}
