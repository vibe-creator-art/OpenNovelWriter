import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Set when building a copy of the source with plugins (scripts/plugins): its node_modules is a link to the one
  // here, which Turbopack refuses unless the root holds both.
  ...(process.env.ONW_BUILD_ROOT ? { turbopack: { root: process.env.ONW_BUILD_ROOT } } : {}),
  // nunjucks: bundling it takes in its optional file watcher (chokidar), which on a Mac with npm's packages reaches
  // the native module of fsevents, and the build fails on that.
  serverExternalPackages: ['docx', '@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', '@abhishek944/pi-image-gen', '@vscode/ripgrep', 'nunjucks'],
  experimental: {
    // The proxy (src/proxy.ts) buffers request bodies and cuts them at this size (10 MB by default). A material
    // import uploads up to MATERIAL_MAX_BYTES (32 MiB, src/lib/materials.ts) plus the multipart framing.
    proxyClientMaxBodySize: '40mb',
  },
};

export default nextConfig;
