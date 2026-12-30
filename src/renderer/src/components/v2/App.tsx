import AppHeader from '@renderer/components/v2/layout/AppHeader';
import { AmbientLight } from '@renderer/components/v2/layout/AmbientLight';
import { DirectionProvider } from '@renderer/components/v2/layout/DirectionProvider';
import MainContent from '@renderer/components/v2/layout/MainContent';
import { PlaylistQueueDialog } from '@renderer/components/v2/layout/PlaylistQueueDialog';
import { TooltipProvider } from '@renderer/components/v2/ui/Tooltip';
import { useAppServices } from '../../v2/useAppServices';
import { usePreferences } from '../../v2/usePreferences';
import BottomBar from '@renderer/components/v2/layout/BottomBar';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useLayoutEffect, useRef } from 'react';
import { cn } from 'cn';

const reveal =
  'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 motion-safe:duration-200 motion-safe:ease-out';

export default function App(): React.JSX.Element {
  useAppServices();
  usePreferences();
  const direction = 'ltr';
  const settings = useSettingsStore((state) => state.settings);
  const compactMode = settings?.compactMode ?? false;
  const headerRef = useRef<HTMLDivElement>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!compactMode) {
      void window.cosmo.window.setCompactMode({ enabled: false });
      return;
    }

    const header = headerRef.current;
    const bottomBar = bottomBarRef.current;
    if (!header || !bottomBar) return;
    let lastHeight = 0;
    const fitWindow = (): void => {
      const contentHeight = header.offsetHeight + bottomBar.offsetHeight;
      if (contentHeight <= 0 || contentHeight === lastHeight) return;
      lastHeight = contentHeight;
      void window.cosmo.window.setCompactMode({ enabled: true, contentHeight });
    };
    const observer = new ResizeObserver(fitWindow);
    observer.observe(header);
    observer.observe(bottomBar);
    fitWindow();

    return () => observer.disconnect();
  }, [compactMode]);

  return (
    <DirectionProvider dir={direction}>
      <TooltipProvider>
        <div
          dir={direction}
          className={cn(
            'isolate grid',
            compactMode ? 'grid-rows-[auto_auto]' : 'h-screen grid-rows-[auto_minmax(0,1fr)_auto]'
          )}
        >
          {settings && !compactMode && (
            <AmbientLight enabled={settings.ambientLightEnabled ?? true} />
          )}
          <div ref={headerRef} data-slot="app-header">
            <AppHeader />
          </div>
          <div hidden={compactMode} className={cn('min-h-0 min-w-0', reveal)}>
            <MainContent />
          </div>
          <div
            ref={bottomBarRef}
            data-slot="app-bottom-bar"
            className={cn('min-w-0', compactMode && reveal)}
          >
            <BottomBar compact={compactMode} />
          </div>
        </div>
        <PlaylistQueueDialog />
      </TooltipProvider>
    </DirectionProvider>
  );
}
