import createMDX from '@next/mdx';

/** Static site (marketing + docs): exported to HTML and served by nginx. */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
  images: { unoptimized: true },
  poweredByHeader: false,
};

export default createMDX({})(nextConfig);
