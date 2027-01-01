import { wgslTurbopackRule } from '@vgpu/wgsl/next';
import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  skipTrailingSlashRedirect: true,
  // /changelog re-renders at runtime (ISR) and reads these via a path the tracer can't follow.
  outputFileTracingIncludes: {
    '/changelog': ['../../packages/core/CHANGELOG.md', '../../packages/core/package.json'],
  },
  turbopack: {
    rules: {
      '*.wgsl': wgslTurbopackRule({ minify: true }),
    },
  },
  async rewrites() {
    return [
      {
        source: '/ingest/static/:path*',
        destination: 'https://us-assets.i.posthog.com/static/:path*',
      },
      {
        source: '/ingest/array/:path*',
        destination: 'https://us-assets.i.posthog.com/array/:path*',
      },
      {
        source: '/ingest/:path*',
        destination: 'https://us.i.posthog.com/:path*',
      },
    ];
  },
};

export default withMDX(config);
