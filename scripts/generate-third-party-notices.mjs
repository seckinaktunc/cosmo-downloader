/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const project = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// These devDependencies contribute code, fonts, or icons to the renderer bundle.
const rendererPackages = [
  'react',
  'react-dom',
  '@fontsource-variable/space-grotesk',
  '@iconify-json/flag',
  '@iconify-json/logos',
  '@tabler/icons-react',
  'shadcn',
  'tailwindcss'
];
const visited = new Set();
const notices = [];

function collect(name, fromDirectory, optional = false) {
  const require = createRequire(join(fromDirectory, 'package.json'));
  const packagePath = require.resolve
    .paths(name)
    .map((directory) => join(directory, name, 'package.json'))
    .find((filePath) => existsSync(filePath));
  if (!packagePath) {
    if (optional) return;
    throw new Error(`Cannot find license metadata for ${name}. Run npm ci first.`);
  }
  if (visited.has(packagePath)) return;
  visited.add(packagePath);

  const directory = dirname(packagePath);
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
  const licenseFiles = readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() && /^(licen[cs]e|copying|notice|copyright|ofl)([._-]|$)/i.test(entry.name)
    )
    .map((entry) => entry.name)
    .sort();
  const sections = [
    `${pkg.name} ${pkg.version}`,
    `License: ${typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license ?? 'See upstream notices')}`,
    `Package: https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`
  ];
  if (pkg.author) {
    sections.push(
      `Author: ${typeof pkg.author === 'string' ? pkg.author : JSON.stringify(pkg.author)}`
    );
  }
  if (pkg.repository) {
    sections.push(
      `Source: ${typeof pkg.repository === 'string' ? pkg.repository : pkg.repository.url}`
    );
  }
  for (const file of licenseFiles) {
    sections.push(`--- ${file} ---\n${readFileSync(join(directory, file), 'utf8').trim()}`);
  }
  // Iconify data packages publish their collection's authors/license in info.json.
  const infoPath = join(directory, 'info.json');
  if (existsSync(infoPath)) {
    const info = JSON.parse(readFileSync(infoPath, 'utf8'));
    sections.push(`Collection attribution:\n${JSON.stringify(info, null, 2)}`);
  }
  if (licenseFiles.length === 0) {
    sections.push(
      'This npm package does not include a separate license file. ' +
        'See its declared license, source, and any separate collection license in this directory.'
    );
  }
  notices.push({ name: `${pkg.name}@${pkg.version}`, text: sections.join('\n\n') });

  // Only shadcn/tailwind.css is bundled. Its CLI dependencies stay in the build environment.
  if (name === 'shadcn') return;

  const optionalDependencies = pkg.optionalDependencies ?? {};
  for (const dependency of new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(optionalDependencies)
  ])) {
    collect(dependency, directory, dependency in optionalDependencies);
  }
}

for (const name of [...Object.keys(project.dependencies), ...rendererPackages]) {
  collect(name, root);
}

const destination = join(root, 'resources', 'licenses', 'npm-THIRD_PARTY_LICENSES.txt');
const separator = '\n\n' + '-'.repeat(80) + '\n\n';
const contents = [
  'Licenses and notices for npm packages contributing code or assets to Cosmo Downloader.\n' +
    'Generated from installed packages by npm run licenses:generate.\n' +
    'Electron and standalone media tool notices are supplied separately.',
  ...notices
    .sort((left, right) => left.name.localeCompare(right.name, 'en'))
    .map((entry) => entry.text)
].join(separator);
mkdirSync(dirname(destination), { recursive: true });
writeFileSync(destination, `${contents}\n`.replace(/\r\n?/g, '\n'));
console.log(`Collected notices for ${notices.length} packages in ${relative(root, destination)}.`);
