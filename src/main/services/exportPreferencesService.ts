import { readExportPreferences, type ExportPreferences } from '../../shared/exportPreferences';
import { loadJsonFileState, replaceFile, toPrettyJson } from '../utils/jsonFileState';

// Keep the preset library out of the app settings snapshots saved with every queue and history entry.
export class ExportPreferencesService {
  private preferences?: ExportPreferences;
  private writes = Promise.resolve();

  constructor(private readonly path: string) {}

  get(): ExportPreferences {
    this.preferences ??= loadJsonFileState(this.path, {
      createFallback: () => readExportPreferences(null),
      deserialize: readExportPreferences
    }).value;
    return this.preferences;
  }

  save(preferences: ExportPreferences): Promise<void> {
    // Never retry a rejected edit on shutdown or expose it before rename.
    this.get();
    const next = readExportPreferences(preferences);
    const write = this.writes.then(async () => {
      await replaceFile(this.path, toPrettyJson(next));
      this.preferences = next;
    });
    this.writes = write.catch(() => undefined);
    return write;
  }

  dispose(): Promise<void> {
    return this.writes;
  }
}
