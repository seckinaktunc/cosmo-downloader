import { readExportPreferences, type ExportPreferences } from '../../shared/exportPreferences';
import { BufferedJsonFile, loadJsonFileState } from '../utils/jsonFileState';

// Keep the preset library out of the app settings snapshots saved with every queue and history entry.
export class ExportPreferencesService {
  private preferences?: ExportPreferences;
  private readonly file: BufferedJsonFile<ExportPreferences>;

  constructor(private readonly path: string) {
    this.file = new BufferedJsonFile(path, { getValue: () => this.get() });
  }

  get(): ExportPreferences {
    this.preferences ??= loadJsonFileState(this.path, {
      createFallback: () => readExportPreferences(null),
      deserialize: readExportPreferences
    }).value;
    return this.preferences;
  }

  async save(preferences: ExportPreferences): Promise<void> {
    this.preferences = readExportPreferences(preferences);
    await this.file.flushNow();
  }

  dispose(): Promise<void> {
    return this.file.flushPendingOnDispose();
  }
}
