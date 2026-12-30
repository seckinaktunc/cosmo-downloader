import { existsSync } from 'fs';
import { dirname, extname, join, parse } from 'path';

import { sanitizeFilename } from '../../shared/fileNaming';
export { sanitizeFilename };

export function createUniquePath(directory: string, filename: string, extension: string): string {
  const safeBase = sanitizeFilename(filename);
  const safeExtension = extension.startsWith('.') ? extension : `.${extension}`;
  let candidate = join(directory, `${safeBase}${safeExtension}`);
  let index = 1;

  while (existsSync(candidate)) {
    candidate = join(directory, `${safeBase} (${index})${safeExtension}`);
    index += 1;
  }

  return candidate;
}

export function replaceExtension(filePath: string, extension: string): string {
  const parsed = parse(filePath);
  const safeExtension = extension.startsWith('.') ? extension : `.${extension}`;
  return join(dirname(filePath), `${parsed.name}${safeExtension}`);
}

export function getPathExtension(filePath: string): string {
  return extname(filePath).replace(/^\./, '').toLowerCase();
}
