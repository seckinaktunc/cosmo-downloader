"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@renderer/components/ui/DropdownMenu";
import { useEffect, useState } from "react";
import type { PlatformDownloadLinks } from "@/lib/releases";
import { cn } from "@/lib/utils";
import Button from "./Button";
import { currentDesktop, type Desktop } from "@/lib/platform";

export default function PlatformDownloads({
  downloads,
}: {
  downloads: PlatformDownloadLinks;
}) {
  const [highlight, setHighlight] = useState<Desktop | "unknown" | null>(null);

  useEffect(() => {
    const complete = () => setHighlight(currentDesktop());
    const reset = () => setHighlight(null);
    window.addEventListener("cosmo:complete", complete);
    window.addEventListener("cosmo:started", reset);
    return () => {
      window.removeEventListener("cosmo:complete", complete);
      window.removeEventListener("cosmo:started", reset);
    };
  }, []);

  const appearance = (platform: Desktop) => ({
    iconSize: 48,
    tooltip: `Download for ${platform}`,
    "aria-label": `Download for ${platform}`,
    variant: "ghost" as const,
    size: "icon" as const,
    "data-active": highlight !== null,
    className: cn(
      "text-white/50 hover:text-white focus-visible:ring-inset",
      platform === "Windows"
        ? "size-full border-y-0 border-x border-white/10"
        : "size-full border-none",
      highlight &&
        (highlight === platform
          ? "bg-white/15 text-white inset-ring-2 inset-ring-white/60"
          : "bg-white/5 text-white"),
    ),
  });

  return (
    <div
      id="platform-downloads"
      className="grid grid-cols-3 bottom-0 left-0 w-full h-32 box-content"
    >
      <span className="sr-only" role="status">
        {highlight &&
          (highlight === "unknown"
            ? "Demo complete. Choose a desktop download."
            : `Demo complete. The ${highlight} download is highlighted.`)}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button icon="apple" {...appearance("macOS")} />
        </DropdownMenuTrigger>

        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Download for macOS"
          className="w-auto min-w-48 border border-border"
        >
          <DropdownMenuLabel>Choose your Mac’s processor</DropdownMenuLabel>
          {[
            { name: "Apple silicon", url: downloads.macArm64 },
            { name: "Intel", url: downloads.macX64 },
          ].map(({ name, url }) => (
            <DropdownMenuItem key={name} asChild>
              <a className="cursor-pointer" href={url ?? downloads.latest}>
                {name}
                {!url && " · View releases"}
              </a>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        icon="windows"
        {...appearance("Windows")}
        href={downloads.windows ?? downloads.latest}
      />
      <Button
        icon="linux"
        {...appearance("Linux")}
        href={downloads.linux ?? downloads.latest}
      />
    </div>
  );
}
