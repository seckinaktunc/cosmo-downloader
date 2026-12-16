import AppHeader from '@renderer/components/v2/layout/AppHeader';
import { AmbientLight } from '@renderer/components/v2/layout/AmbientLight';
import { DirectionProvider } from '@renderer/components/v2/layout/DirectionProvider';
import MainContent from '@renderer/components/v2/layout/MainContent';
import { TooltipProvider } from '@renderer/components/v2/ui/Tooltip';
import { useAppServices } from '../../v2/useAppServices';
import BottomBar from '@renderer/components/v2/layout/BottomBar';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useLayoutEffect, useRef } from 'react';
import { cn } from 'cn';

export default function App(): React.JSX.Element {
  useAppServices();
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

    let frame = 0;
    let lastHeight = 0;
    const fitWindow = (): void => {
      frame = 0;
      if (!headerRef.current || !bottomBarRef.current) return;
      const contentHeight = Math.ceil(
        headerRef.current.getBoundingClientRect().height +
          bottomBarRef.current.getBoundingClientRect().height
      );
      if (
        contentHeight <= 0 ||
        (contentHeight === lastHeight && window.innerHeight === contentHeight)
      ) {
        return;
      }
      lastHeight = contentHeight;
      void window.cosmo.window.setCompactMode({ enabled: true, contentHeight });
    };
    const scheduleFit = (): void => {
      if (!frame) frame = window.requestAnimationFrame(fitWindow);
    };
    const observer = new ResizeObserver(scheduleFit);
    if (headerRef.current) observer.observe(headerRef.current);
    if (bottomBarRef.current) observer.observe(bottomBarRef.current);
    window.addEventListener('resize', scheduleFit);
    fitWindow();

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', scheduleFit);
      window.cancelAnimationFrame(frame);
    };
  }, [compactMode]);

  return (
    <DirectionProvider dir={direction}>
      <TooltipProvider side={compactMode ? 'right' : 'top'}>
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
          <div hidden={compactMode} className="min-h-0">
            <MainContent />
          </div>
          <div ref={bottomBarRef} hidden={compactMode} data-slot="app-bottom-bar">
            <BottomBar />
          </div>
        </div>
      </TooltipProvider>
    </DirectionProvider>
  );
}
