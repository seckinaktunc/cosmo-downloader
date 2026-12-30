/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { createHash } from 'node:crypto';
import { readFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platforms, expectedDigests, sourceFor } from './download-binaries.mjs';

const manifest = new URL('../docs/source-review.json', import.meta.url);
// Only the explicitly authorized v2.0.0 tag can ship with an incomplete archive
// review. Manual audits and all other versions still require the full record.
export function deferredSourceReview(ref, version) {
  return ref === 'refs/tags/v2.0.0' && version === '2.0.0';
}

function releaseException() {
  return deferredSourceReview(
    process.env.GITHUB_REF,
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  );
}

const targets = ['win32-x64', 'linux-x64', 'darwin-x64', 'darwin-arm64'];
const sha = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const nonempty = (value) => typeof value === 'string' && !!value.trim();
const flagsDigest = (value) => createHash('sha256').update(value).digest('hex');

// Match the exact inputs before signing. Platform signing can change the final digest.
export function reviewTemplate() {
  return Object.fromEntries(
    targets.map((platform) => {
      const { ytDlp, deno, ffmpeg } = platforms[platform];
      const tools = Object.fromEntries(
        [ytDlp, deno, ...ffmpeg].map((asset) => {
          const name = asset.output ?? asset.binary;
          const tool = name.replace(/\.exe$/, '');
          const pin = expectedDigests(asset.url);
          return [
            name,
            {
              ...sourceFor(tool, platform),
              url: asset.url,
              inputSha256: pin.sha256,
              executableSha256: pin.executableSha256 ?? (asset.archiveName ? null : pin.sha256),
              ...(tool === 'ffmpeg' || tool === 'ffprobe' ? { buildFlagsSha256: null } : {})
            }
          ];
        })
      );
      return [
        platform,
        {
          tools,
          sourceArchive: null,
          sourceSha256: null,
          reviewReference: null,
          redistributionApproved: false
        }
      ];
    })
  );
}

function validArchive(value) {
  if (!nonempty(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.href === value &&
    !/[<>\s]/.test(value)
  );
}

/**
 * @param {object} records
 * @param {{platform:string, tools:object, version?:string}} [candidate]
 * @param {boolean} [deferred]
 */
export function verifyRecords(records, candidate, deferred = false) {
  if (deferred && candidate && candidate.version !== '2.0.0')
    throw Error('Unexpected candidate version for the v2.0.0 source review exception');
  const errors = [];
  const template = reviewTemplate();
  if (candidate && !targets.includes(candidate.platform))
    throw Error('Unrecognized packaged platform');
  for (const [platform, expected] of Object.entries(template)) {
    const row = records?.[platform];
    const missing = [];
    if (!deferred && (!validArchive(row?.sourceArchive) || !sha(row?.sourceSha256)))
      missing.push('public source archive and SHA-256');
    if (!deferred && (!nonempty(row?.reviewReference) || row?.redistributionApproved !== true))
      missing.push(
        'review of source, dependencies, patches, build instructions and permission to share'
      );
    for (const [name, spec] of Object.entries(expected.tools)) {
      const saved = row?.tools?.[name];
      if (
        !saved ||
        Object.entries(spec).some(([key, value]) => {
          if (deferred && key === 'buildFlagsSha256' && saved[key] === null) return false;
          return value === null ? !sha(saved[key]) : saved[key] !== value;
        })
      ) {
        missing.push(name + ' input, binary or build evidence');
        continue;
      }
      if (candidate?.platform === platform) {
        const actual = candidate.tools?.[name];
        if (
          !actual ||
          !sha(actual.packagedSha256) ||
          actual.executableSha256 !== saved.executableSha256 ||
          actual.url !== saved.url ||
          actual.inputSha256 !== saved.inputSha256 ||
          (Object.hasOwn(spec, 'buildFlagsSha256') &&
            (!nonempty(actual.buildFlags) ||
              (saved.buildFlagsSha256 !== null &&
                flagsDigest(actual.buildFlags) !== saved.buildFlagsSha256)))
        )
          missing.push(name + ' matching candidate');
      }
    }
    if (missing.length) errors.push(platform + ' needs ' + missing.join(', '));
  }
  if (errors.length)
    throw Error('Public release stopped. See docs/BINARY_PROVENANCE.md.\n' + errors.join('\n'));
}

// Verify recipient access without credentials. Hash the stream without retaining the archive.
export async function verifyArchives(records, download = fetch) {
  verifyRecords(records);
  const checked = new Map();
  for (const platform of targets) {
    const { sourceArchive: url, sourceSha256 } = records[platform];
    if (!checked.has(url)) {
      const response = await download(url, {
        signal: AbortSignal.timeout(300_000),
        credentials: 'omit',
        redirect: 'error'
      });
      if (response.status !== 200 || !response.body)
        throw Error('Unavailable source archive for ' + platform);
      const hash = createHash('sha256');
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        hash.update(chunk);
      }
      if (!size) throw Error('Empty source archive for ' + platform);
      checked.set(url, hash.digest('hex'));
    }
    if (checked.get(url) !== sourceSha256) throw Error('Incorrect source digest for ' + platform);
  }
}

export async function checkSourceArchives() {
  const records = JSON.parse(readFileSync(manifest, 'utf8'));
  await verifyArchives(records);
  return records;
}

export async function checkPublication() {
  if (releaseException()) {
    verifyRecords(JSON.parse(readFileSync(manifest, 'utf8')), undefined, true);
    appendFileSync(
      'release-context/release-notes.md',
      '\n\n## Bundled tools\n\n' +
        '[Licenses and upstream sources](https://github.com/seckinaktunc/cosmo-downloader/blob/v2.0.0/THIRD_PARTY_NOTICES.md) · ' +
        '[Tool versions and build references](https://github.com/seckinaktunc/cosmo-downloader/blob/v2.0.0/docs/BINARY_PROVENANCE.md)\n'
    );
    return;
  }
  const records = await checkSourceArchives();
  const links = targets.map(
    (platform) =>
      '- ' +
      platform +
      ' <' +
      records[platform].sourceArchive +
      '> (SHA-256 ' +
      records[platform].sourceSha256 +
      ')'
  );
  appendFileSync(
    'release-context/release-notes.md',
    '\n\n## Bundled tool sources and build instructions\n\n' + links.join('\n') + '\n'
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const records = JSON.parse(readFileSync(manifest, 'utf8'));
    const deferred = releaseException() && ['--release', '--candidate'].includes(process.argv[2]);
    const candidate =
      process.argv[2] === '--candidate'
        ? JSON.parse(readFileSync('dist/release-evidence.json', 'utf8'))
        : undefined;
    if (process.argv[2] === '--online') await verifyArchives(records);
    else verifyRecords(records, candidate, deferred);
    if (deferred) console.warn('v2.0.0 tool inputs verified. Source archive review deferred.');
    else console.log('Source review check passed.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
