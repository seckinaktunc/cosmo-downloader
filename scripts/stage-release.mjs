/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { checkPublication } from './verify-source-review.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetDigest, assetSize, releaseTargets } from './verify-release-assets.mjs';

export function stageRelease({ tag, pkg, directory, gh }) {
  if (tag !== 'v' + pkg.version) throw new Error('Unexpected release tag.');
  const releases = 'repos/{owner}/{repo}/releases';
  // Include drafts. Never replace files or publish a draft from a different run.
  const releaseId = () =>
    gh([
      'api',
      releases + '?per_page=100',
      '--paginate',
      '--jq',
      '.[] | select(.tag_name == ' + JSON.stringify(tag) + ') | .id'
    ]).trim();
  if (releaseId())
    throw new Error(
      'A release or draft already exists for ' + tag + '. Review it before retrying.'
    );

  const expected = Object.values(releaseTargets(pkg)).flatMap((target) =>
    [...target.files, ...target.sidecars, target.manifest].map((name) => {
      const path = join(directory, target.directory, name);
      return {
        name,
        path,
        size: assetSize(path),
        digest: 'sha256:' + assetDigest(path, 'sha256', 'hex')
      };
    })
  );
  gh([
    'release',
    'create',
    tag,
    '--draft',
    '--verify-tag',
    '--title',
    tag,
    '--notes-file',
    'release-context/release-notes.md',
    ...expected.map((file) => file.path)
  ]);

  const id = releaseId();
  if (!/^\d+$/.test(id)) throw new Error('Missing or ambiguous draft ID.');
  const endpoint = releases + '/' + id;
  const draft = JSON.parse(gh(['api', endpoint]));
  if (draft.draft !== true || draft.tag_name !== tag || draft.assets?.length !== expected.length)
    throw new Error('Unexpected release draft or asset count.');
  for (const { name, size, digest } of expected) {
    const asset = draft.assets.find((entry) => entry.name === name);
    if (asset?.state !== 'uploaded' || asset.size !== size || asset.digest !== digest)
      throw new Error('Uploaded release asset failed verification: ' + name);
  }
  gh(['api', endpoint, '--method', 'PATCH', '-F', 'draft=false', '--silent']);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  await checkPublication();
  stageRelease({
    tag: process.env.GITHUB_REF_NAME,
    pkg: JSON.parse(readFileSync('package.json', 'utf8')),
    directory: 'release-assets',
    gh: (args) => execFileSync('gh', args, { encoding: 'utf8' })
  });
}
