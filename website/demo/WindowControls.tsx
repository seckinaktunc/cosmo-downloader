import { useEffect, useState } from 'react';
import { Button } from '@renderer/components/ui/Button';
import { Icon } from '@renderer/components/ui/Icon';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { currentDesktop } from '../lib/platform';
import './window-controls.css';

const platform = currentDesktop();
const mac = platform === 'macOS';
const actions = mac
  ? (['close', 'minimize', 'maximize'] as const)
  : (['minimize', 'maximize', 'close'] as const);

// Electron normally supplies these buttons over AppHeader's empty side column.
export function WindowControls() {
  const compact = useSettingsStore((s) => s.settings?.compactMode);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== window.parent || event.origin !== location.origin) return;
      if (event.data?.type === 'cosmo:maximized' && typeof event.data.value === 'boolean') {
        setMaximized(event.data.value);
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);

  const restore = maximized && !compact;
  const labels = {
    minimize: 'Minimize',
    maximize: restore ? 'Restore' : 'Maximize',
    close: 'Close'
  };
  const icons = {
    minimize: 'minus',
    maximize: mac ? 'plus' : restore ? 'copy' : 'square',
    close: 'close'
  } as const;

  return (
    <div
      role="group"
      aria-label="Window controls"
      data-window-controls=""
      data-platform={platform === 'unknown' ? 'Windows' : platform}
    >
      {actions.map((action) => (
        <Button
          key={action}
          type="button"
          size="icon"
          variant="ghost"
          aria-label={labels[action]}
          title={labels[action]}
          data-window-action={action}
          disabled={action === 'maximize' && compact}
          onClick={() =>
            window.parent.postMessage({ type: 'cosmo:window', action }, location.origin)
          }
        >
          <Icon name={icons[action]} aria-hidden="true" />
        </Button>
      ))}
    </div>
  );
}
