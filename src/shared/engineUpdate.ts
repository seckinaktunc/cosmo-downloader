export type EngineUpdateAction = 'automatic' | 'check' | 'install';

export type ComponentUpdate = {
  name: 'FFmpeg' | 'Deno';
  currentVersion: string;
  latestVersion?: string;
  status: 'current' | 'available' | 'error';
};

export type EngineUpdateState = {
  status: 'current' | 'available' | 'updated' | 'error';
  currentVersion: string;
  latestVersion?: string;
  error?: string;
  components?: ComponentUpdate[];
};
