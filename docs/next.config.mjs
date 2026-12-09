import { createMDX } from 'fumadocs-mdx/next';
import { fileURLToPath } from 'node:url';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
    reactStrictMode: true,
    serverExternalPackages: ['@takumi-rs/image-response'],
    turbopack: { root: fileURLToPath(new URL('..', import.meta.url)) },
    rewrites: async () => [{ source: '/docs/:path*.mdx', destination: '/llms.mdx/docs/:path*' }]
};

export default withMDX(config);
