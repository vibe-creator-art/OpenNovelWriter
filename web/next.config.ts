import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['docx', '@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', '@abhishek944/pi-image-gen', '@vscode/ripgrep'],
  experimental: {
    // The proxy (src/proxy.ts) buffers request bodies and cuts them at this size (10 MB by default). A material
    // import uploads up to MATERIAL_MAX_BYTES (32 MiB, src/lib/materials.ts) plus the multipart framing.
    proxyClientMaxBodySize: '40mb',
  },
};

export default nextConfig;
