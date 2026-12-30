import type { OutputFormat } from '../../../shared/types';

import { sanitizeFilename as sanitizeOutputFilename } from '../../../shared/fileNaming';
export { sanitizeOutputFilename };

export type EditableSavePathParts = {
  leadingPath: string;
  basename: string;
  trailingSuffix: string;
};

function getLastSeparatorIndex(filePath: string): number {
  return Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
}

function getSeparator(filePath: string): '/' | '\\' {
  return filePath.lastIndexOf('\\') > filePath.lastIndexOf('/') ? '\\' : '/';
}

function splitOutputPath(filePath: string): EditableSavePathParts {
  const separatorIndex = getLastSeparatorIndex(filePath);
  const leadingPath = separatorIndex >= 0 ? filePath.slice(0, separatorIndex + 1) : '';
  const filename = separatorIndex >= 0 ? filePath.slice(separatorIndex + 1) : filePath;
  const dotIndex = filename.lastIndexOf('.');
  const basename = dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
  const trailingSuffix = dotIndex > 0 ? filename.slice(dotIndex) : '';

  return { leadingPath, basename, trailingSuffix };
}

export function getOutputDirectory(filePath?: string): string | undefined {
  if (!filePath) {
    return undefined;
  }

  const trimmed = filePath.trim();
  const separatorIndex = getLastSeparatorIndex(trimmed);
  if (separatorIndex < 0) {
    return undefined;
  }

  if (separatorIndex === 0) {
    return trimmed[0];
  }

  return trimmed.slice(0, separatorIndex);
}

export function buildOutputPath(
  directory: string,
  title: string,
  outputFormat: OutputFormat
): string {
  const trimmedDirectory = directory.trim();
  const separator = getSeparator(trimmedDirectory);
  const withoutTrailingSeparator = trimmedDirectory.replace(/[\\/]+$/g, '');
  const normalizedDirectory =
    withoutTrailingSeparator.length > 0 ? withoutTrailingSeparator : separator;

  if (normalizedDirectory === separator) {
    return `${normalizedDirectory}${sanitizeOutputFilename(title)}.${outputFormat}`;
  }

  return `${normalizedDirectory}${separator}${sanitizeOutputFilename(title)}.${outputFormat}`;
}

export function replaceOutputExtension(filePath: string, outputFormat: OutputFormat): string {
  const { leadingPath, basename } = splitOutputPath(filePath);
  return `${leadingPath}${basename}.${outputFormat}`;
}

export function replaceOutputBasename(filePath: string, basename: string): string {
  const { leadingPath, trailingSuffix } = splitOutputPath(filePath);
  return `${leadingPath}${basename}${trailingSuffix}`;
}

export function resetOutputBasename(filePath: string, title: string): string {
  const { basename } = splitOutputPath(filePath);
  return replaceOutputBasename(filePath, sanitizeOutputFilename(title, basename || 'video'));
}

export function getEffectiveSavePath(
  filePath: string | undefined,
  outputFormat: OutputFormat,
  createFolderPerDownload: boolean
): string | undefined {
  if (!filePath) {
    return undefined;
  }

  const pathWithExtension = replaceOutputExtension(filePath, outputFormat);
  if (!createFolderPerDownload) {
    return pathWithExtension;
  }

  const separatorIndex = getLastSeparatorIndex(pathWithExtension);
  const directory =
    separatorIndex === 0
      ? pathWithExtension[0]
      : separatorIndex > 0
        ? pathWithExtension.slice(0, separatorIndex)
        : '';
  const filename =
    separatorIndex >= 0 ? pathWithExtension.slice(separatorIndex + 1) : pathWithExtension;
  const dotIndex = filename.lastIndexOf('.');
  const basename = dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
  const safeBasename = sanitizeOutputFilename(basename);
  const separator = getSeparator(pathWithExtension);

  if (!directory) {
    return `${safeBasename}${separator}${safeBasename}.${outputFormat}`;
  }

  return `${directory}${separator}${safeBasename}${separator}${safeBasename}.${outputFormat}`;
}

export function getEditableSavePathParts(
  filePath: string | undefined,
  outputFormat: OutputFormat,
  createFolderPerDownload: boolean
): EditableSavePathParts | undefined {
  const effectivePath = getEffectiveSavePath(filePath, outputFormat, createFolderPerDownload);
  if (!effectivePath) {
    return undefined;
  }

  return splitOutputPath(effectivePath);
}

export function getStoredSavePathParts(filePath?: string): EditableSavePathParts | undefined {
  if (!filePath) {
    return undefined;
  }

  return splitOutputPath(filePath);
}
