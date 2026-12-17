import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Pin the project root so Turbopack never picks a parent folder (e.g. a stray
  // package-lock.json in your user folder) as the workspace root.
  turbopack: { root: path.resolve(__dirname) },
  // The API is called with trailing slashes (/api/v1/auth/login/); don't redirect them.
  skipTrailingSlashRedirect: true,
  serverExternalPackages: ['mongodb', 'exceljs'],
  reactCompiler: true,
  allowedDevOrigins: [
    'localhost',
    '127.0.0.1',
    ...(process.env.HOST_IP ? [process.env.HOST_IP] : []),
    'bookmart-web.gourabacharjee.website',
  ],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
};

export default nextConfig;
