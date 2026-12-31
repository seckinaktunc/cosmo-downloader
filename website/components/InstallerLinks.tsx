import { getPlatformDownloads } from "@/lib/releases";

export default async function InstallerLinks() {
  const links = await getPlatformDownloads(process.env.GITHUB_TOKEN);
  const installers = [
    ["Windows x64 (.exe)", links.windows],
    ["macOS for Apple silicon (.dmg)", links.macArm64],
    ["macOS for Intel (.dmg)", links.macX64],
    ["Linux x64 (.AppImage)", links.linux],
  ] as const;

  return (
    <ul>
      {installers.map(([name, url]) => (
        <li key={name}>
          <a href={url ?? links.latest}>
            {name}
            {!url && " — view release files on GitHub"}
          </a>
        </li>
      ))}
    </ul>
  );
}
