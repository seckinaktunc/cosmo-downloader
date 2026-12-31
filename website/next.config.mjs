import { createMDX } from 'fumadocs-mdx/next';
import { join } from 'node:path';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  // Next imports the renderer's components, but OpenNext resolves its
  // standalone server relative to the website's own lockfile.
  outputFileTracingRoot: import.meta.dirname,
  webpack(config) {
    // Imports from the desktop tree must resolve Next's own React aliases
    // even though Next is installed only inside the website.
    config.resolve.modules.push(join(import.meta.dirname, 'node_modules'));
    return config;
  },
};

export default withMDX(config);
