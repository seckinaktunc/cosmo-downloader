import {
  IconAdjustmentsHorizontal,
  IconAdjustmentsHorizontalFilled,
  IconAlertTriangle,
  IconArrowRight,
  IconArrowLeft,
  IconPlus,
  IconBrandChrome,
  IconBrandEdge,
  IconBrandFirefox,
  IconBrandOpera,
  IconBrandSafari,
  IconBrandVivaldi,
  IconBrowser,
  IconCalendarTime,
  IconCheck,
  IconChevronDown,
  IconChevronsDown,
  IconCircleOff,
  IconClipboardText,
  IconClock,
  IconCloudCheck,
  IconCloudX,
  IconCopy,
  IconDatabase,
  IconDeviceDesktop,
  IconDotsVerticalFilled,
  IconDownload,
  IconExternalLink,
  IconFolder,
  IconFolderOpen,
  IconGripVertical,
  IconHeart,
  IconHistory,
  IconInfoCircle,
  IconLanguage,
  IconList,
  IconLoader2,
  IconLogs,
  IconMinus,
  IconMoon,
  IconMusic,
  IconPinFilled,
  IconPin,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlaylistAdd,
  IconPlaylistX,
  IconReload,
  IconSearch,
  IconSettings,
  IconSettingsFilled,
  IconSmartHome,
  IconSquare,
  IconSquarePlus,
  IconSun,
  IconTrashX,
  IconVideo,
  IconVideoFilled,
  IconWorld,
  IconX,
  IconChevronRight,
  IconChevronsRight,
  IconChevronsUp,
  IconChevronUp,
  type TablerIcon,
  type IconProps as TablerIconProps,
  IconPhoto,
  IconViewportShort,
  IconViewportTall
} from '@tabler/icons-react';
import { cn } from 'cn';
import * as React from 'react';

const icons = {
  home: IconSmartHome,
  video: IconVideo,
  videoFilled: IconVideoFilled,
  music: IconMusic,
  settings: IconSettings,
  settingsFilled: IconSettingsFilled,
  sun: IconSun,
  moon: IconMoon,
  desktop: IconDeviceDesktop,
  copy: IconCopy,
  paste: IconClipboardText,
  check: IconCheck,
  trash: IconTrashX,
  heart: IconHeart,
  close: IconX,
  download: IconDownload,
  clock: IconClock,
  calendarTime: IconCalendarTime,
  cloudCheck: IconCloudCheck,
  cloudX: IconCloudX,
  database: IconDatabase,
  spinner: IconLoader2,
  stop: IconPlayerStop,
  play: IconPlayerPlay,
  playlistAdd: IconPlaylistAdd,
  playlistRemove: IconPlaylistX,
  pause: IconPlayerPause,
  grip: IconGripVertical,
  minus: IconMinus,
  square: IconSquare,
  folder: IconFolder,
  arrowRight: IconArrowRight,
  arrowLeft: IconArrowLeft,
  plus: IconPlus,
  brandChrome: IconBrandChrome,
  brandEdge: IconBrandEdge,
  brandFirefox: IconBrandFirefox,
  brandOpera: IconBrandOpera,
  brandSafari: IconBrandSafari,
  brandVivaldi: IconBrandVivaldi,
  browser: IconBrowser,
  chevronUp: IconChevronUp,
  chevronsUp: IconChevronsUp,
  chevronDown: IconChevronDown,
  chevronsDown: IconChevronsDown,
  chevronRight: IconChevronRight,
  chevronsRight: IconChevronsRight,
  adjustments: IconAdjustmentsHorizontal,
  adjustmentsFilled: IconAdjustmentsHorizontalFilled,
  history: IconHistory,
  language: IconLanguage,
  list: IconList,
  info: IconInfoCircle,
  warning: IconAlertTriangle,
  world: IconWorld,
  pin: IconPin,
  pinFilled: IconPinFilled,
  external: IconExternalLink,
  add: IconSquarePlus,
  reload: IconReload,
  search: IconSearch,
  move: IconDotsVerticalFilled,
  folderOpen: IconFolderOpen,
  none: IconCircleOff,
  logs: IconLogs,
  photo: IconPhoto,
  compact: IconViewportShort,
  expanded: IconViewportTall
} as const satisfies Record<string, TablerIcon>;

type IconName = keyof typeof icons;

type IconProps = Omit<TablerIconProps, 'ref'> & {
  name: IconName;
};

const Icon = React.forwardRef<SVGSVGElement, IconProps>(
  ({ name, size = 20, strokeWidth = 2, color = 'currentColor', className, ...props }, ref) => {
    const IconComponent = icons[name];

    return (
      <IconComponent
        ref={ref}
        data-slot="icon"
        size={size}
        strokeWidth={strokeWidth}
        color={color}
        className={cn(name === 'spinner' && 'animate-spin', className)}
        {...props}
      />
    );
  }
);

Icon.displayName = 'Icon';

// eslint-disable-next-line react-refresh/only-export-components
export { Icon, icons };
export type { IconName, IconProps };
