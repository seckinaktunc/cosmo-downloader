export const IPC_CHANNELS = {
  search: {
    online: 'search:online',
    cancel: 'search:cancel',
    local: 'search:local',
    getSettings: 'search:get-settings',
    saveSettings: 'search:save-settings'
  },
  app: {
    environment: 'app:environment'
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    reset: 'settings:reset',
    getExportPreferences: 'settings:get-export-preferences',
    saveExportPreferences: 'settings:save-export-preferences',
    chooseOutputPath: 'settings:choose-output-path'
  },
  clipboard: {
    link: 'clipboard:link',
    readText: 'clipboard:read-text',
    writeText: 'clipboard:write-text'
  },
  thumbnail: {
    download: 'thumbnail:download',
    copyImage: 'thumbnail:copy-image',
    openExternal: 'thumbnail:open-external'
  },
  shell: {
    openPath: 'shell:open-path'
  },
  system: {
    detectCookieBrowsers: 'system:detect-cookie-browsers'
  },
  video: {
    fetchMetadata: 'video:fetch-metadata',
    cancelMetadata: 'video:cancel-metadata',
    fetchLifecycle: 'video:fetch-lifecycle',
    fetchScrubPreviewFragment: 'video:fetch-scrub-preview-fragment',
    getCacheSummary: 'video:get-cache-summary',
    clearCache: 'video:clear-cache'
  },
  download: {
    start: 'download:start',
    cancel: 'download:cancel',
    progress: 'download:progress',
    state: 'download:state'
  },
  logs: {
    latest: 'logs:latest',
    read: 'logs:read',
    copyAll: 'logs:copy-all',
    append: 'logs:append',
    reset: 'logs:reset'
  },
  queue: {
    get: 'queue:get',
    add: 'queue:add',
    addPlaylist: 'queue:add-playlist',
    start: 'queue:start',
    pause: 'queue:pause',
    resume: 'queue:resume',
    cancelActive: 'queue:cancel-active',
    skipActive: 'queue:skip-active',
    remove: 'queue:remove',
    removeMany: 'queue:remove-many',
    reorder: 'queue:reorder',
    move: 'queue:move',
    moveMany: 'queue:move-many',
    updateExportSettings: 'queue:update-export-settings',
    retry: 'queue:retry',
    clear: 'queue:clear',
    snapshot: 'queue:snapshot',
    progress: 'queue:progress'
  },
  history: {
    get: 'history:get',
    remove: 'history:remove',
    removeMany: 'history:remove-many',
    clear: 'history:clear',
    recordFetch: 'history:record-fetch',
    updateExportSettings: 'history:update-export-settings',
    requeue: 'history:requeue',
    startDownload: 'history:start-download',
    getFileSize: 'history:get-file-size',
    openOutput: 'history:open-output',
    openMedia: 'history:open-media',
    openFolder: 'history:open-folder',
    copySource: 'history:copy-source',
    changed: 'history:changed'
  },
  updates: {
    getState: 'updates:get-state',
    checkNow: 'updates:check-now',
    checkEngine: 'updates:check-engine',
    download: 'updates:download',
    install: 'updates:install',
    state: 'updates:state',
    splashEvent: 'updates:splash-event',
    continueWithoutUpdate: 'updates:continue-without-update',
    openReleasePage: 'updates:open-release-page'
  },
  window: {
    action: 'window:action',
    titleBarMouseDown: 'window:title-bar-mouse-down',
    setAlwaysOnTop: 'window:set-always-on-top',
    setCompactMode: 'window:set-compact-mode',
    setMinimumHeight: 'window:set-minimum-height'
  }
} as const;
