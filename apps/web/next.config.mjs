import createMDX from '@next/mdx';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/** Static site (marketing + docs): exported to HTML and served by nginx. */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
  images: { unoptimized: true },
  poweredByHeader: false,
};

// The marketing pages are static files in public/ (scripts/build-site.mjs). nginx serves
// /features/ from features/index.html; `next dev` needs these rewrites to do the same.
const devRewrites = async () => [
  { source: '/', destination: '/index.html' },
  { source: '/:page(features|security|pricing|contact)/', destination: '/:page/index.html' },
];

export default (phase) =>
  createMDX({})(
    phase === PHASE_DEVELOPMENT_SERVER
      ? { ...nextConfig, output: undefined, rewrites: devRewrites }
      : nextConfig,
  );
