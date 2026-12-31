"use client";

import {
  Icon as AppIcon,
  type IconName as AppIconName,
} from "@renderer/components/ui/Icon";
import {
  IconBrandAppleFilled,
  IconBrandGithubFilled,
  IconBrandWindowsFilled,
  IconEye,
  IconGitFork,
  IconStarFilled,
} from "@tabler/icons-react";
import LinuxIcon from "../icons/LinuxIcon";

// The renderer doesn't need the site's installer and repository icons.
const siteIcons = {
  github: IconBrandGithubFilled,
  apple: IconBrandAppleFilled,
  windows: IconBrandWindowsFilled,
  linux: LinuxIcon,
  star: IconStarFilled,
  eye: IconEye,
  fork: IconGitFork,
};

export type IconName = AppIconName | keyof typeof siteIcons;

function isSiteIcon(name: IconName): name is keyof typeof siteIcons {
  return Object.hasOwn(siteIcons, name);
}

export default function Icon({
  name,
  size = 20,
  color,
  className,
}: {
  name: IconName;
  size?: number;
  color?: string;
  className?: string;
}) {
  const style = { width: `${size / 16}rem`, height: `${size / 16}rem` };
  const props = { color, className, style, "aria-hidden": true };
  if (!isSiteIcon(name)) return <AppIcon name={name} {...props} />;
  const SiteIcon = siteIcons[name];
  return <SiteIcon data-slot="icon" {...props} />;
}
