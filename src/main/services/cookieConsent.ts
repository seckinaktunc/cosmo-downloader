import type { AppSettings } from '../../shared/types';

// Queue and history records are snapshots. They cannot grant new permission,
// including when the user has selected a different browser since the fetch.
export function withCookieConsent(
  saved: AppSettings,
  current: AppSettings,
  originalBrowser = saved.cookiesBrowser
): AppSettings {
  return {
    ...saved,
    cookiesBrowser:
      saved.cookiesBrowser === current.cookiesBrowser && saved.cookiesBrowser === originalBrowser
        ? saved.cookiesBrowser
        : 'none'
  };
}
