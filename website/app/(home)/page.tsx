/* eslint-disable @next/next/no-img-element */
import AppDemo, { MobileDemo } from "@/components/ui/AppDemo";
import PlatformDownloads from "@/components/ui/PlatformDownloads";
import { getPlatformDownloads } from "@/lib/releases";
import AppIcon from "@/components/ui/AppIcon";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { RippleBackground } from "@/components/ui/RippleBackground";
import { appName, gitConfig } from "@/lib/shared";
import type { Metadata } from "next";
import Link from "next/link";

const title = "Cosmo Downloader – Free Video Downloader for Windows, Mac & Linux";
const description =
  "Save videos and playlists, extract MP3 audio, and trim clips with Cosmo Downloader. Try the demo or get the free app for Windows, macOS, and Linux.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/" },
  openGraph: {
    title,
    description,
    type: "website",
    siteName: appName,
    url: "/",
  },
  twitter: { card: "summary", title, description },
};

const token = process.env.GITHUB_TOKEN;

type GitHubStats = {
  stargazers_count: number;
  subscribers_count: number;
  forks_count: number;
  owner: {
    avatar_url: string;
  };
};

async function getGitHubStats(): Promise<GitHubStats | null> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "cosmodownloader.app",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(4000),
      },
    );

    if (!response.ok) {
      return null;
    }

    const repository = (await response.json()) as GitHubStats;
    return repository;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const [githubStats, downloads] = await Promise.all([
    getGitHubStats(),
    getPlatformDownloads(token),
  ]);
  const avatarUrl =
    githubStats?.owner.avatar_url ?? `https://github.com/${gitConfig.user}.png?size=48`;

  return (
    <div className="relative isolate grid min-h-dvh flex-1 grid-cols-1 overflow-clip bg-gray-900 p-4 text-foreground lg:grid-cols-[minmax(28rem,30%)_1fr]">
      <div className="absolute inset-0 -z-10 lg:hidden">
        <RippleBackground />
      </div>
      <aside
        data-site-panel=""
        className="cosmo-window relative z-20 flex min-w-0 flex-col bg-black/85 bg-radial-[at_100%_100%] from-white/10 to-transparent to-75%"
      >
        <div className="@container flex h-12 items-center justify-between px-4 gap-2 border-b border-white/10 text-sm text-white/50">
          <div className="flex items-center gap-2 min-w-0 truncate">
            <img
              src={avatarUrl}
              className="size-6 rounded-full"
              alt="Seçkin Aktunç profile picture"
            />{" "}
            <Link href="https://www.seckinaktunc.com/" target="_blank" rel="noreferrer">
              <span className="hover:text-white whitespace-nowrap">
                <span className="@max-[23rem]:sr-only">Created by </span>
                <b>Seçkin Aktunç</b>
              </span>
            </Link>
          </div>
          {githubStats && (
            <Link
              href={`https://github.com/${gitConfig.user}/${gitConfig.repo}`}
              target="_blank"
              rel="noreferrer"
              className="flex h-12 items-center gap-3 hover:text-white whitespace-nowrap"
            >
              <span className="flex items-center gap-1">
                <Icon name="star" size={16} color="rgb(var(--primary))" />
                {githubStats.stargazers_count}{" "}
                <span className="@max-[35rem]:sr-only">stars</span>
              </span>
              <span className="flex items-center gap-1">
                <Icon name="eye" size={16} color="rgb(var(--primary))" />
                {githubStats.subscribers_count}{" "}
                <span className="@max-[35rem]:sr-only">subscribers</span>
              </span>
              <span className="flex items-center gap-1">
                <Icon name="fork" size={16} color="rgb(var(--primary))" />
                {githubStats.forks_count}{" "}
                <span className="@max-[35rem]:sr-only">forks</span>
              </span>
            </Link>
          )}
        </div>
        <div className="flex flex-col items-start justify-center gap-8 px-[clamp(1.5rem,3.75vw,6rem)] py-10 flex-1">
          <div className="relative flex items-center justify-center">
            <AppIcon className="h-20" />
            <div className="absolute size-16 animate-pulse rounded-full bg-white blur-[3rem]" />
          </div>
          <div className="flex flex-col items-start gap-4">
            <h1 className="text-4xl font-medium leading-tight">
              A powerful video downloader,
              <br />
              made for power users.
            </h1>
            <p className="text-base text-white/50">
              Cosmo Downloader wraps the raw power of yt-dlp and FFmpeg to give full control
              over your downloads. No pay-walls, no ads; just a powerful, user-friendly and
              sexy downloader.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button label="Documentation" icon="info" href="/docs" target="_blank" />
            <Button
              label="View on GitHub"
              icon="github"
              variant="secondary"
              href={`https://github.com/${gitConfig.user}/${gitConfig.repo}`}
              target="_blank"
            />
            <MobileDemo />
          </div>
        </div>
        <div className="flex items-center justify-center w-full gap-2 h-12 text-white/50 border-b border-white/10">
          <Icon name="download" color="rgb(var(--primary))" />
          <span>Available on all platforms.</span>
        </div>
        <PlatformDownloads downloads={downloads} />
      </aside>
      <div className="relative hidden min-w-0 lg:block">
        <div className="absolute inset-0 flex flex-col items-center justify-center px-[clamp(2rem,4.5vw,8rem)]">
          <AppDemo />
        </div>
      </div>
    </div>
  );
}
