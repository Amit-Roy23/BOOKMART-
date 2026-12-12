import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // The API is called with trailing slashes (/api/v1/auth/login/); don't redirect them.
  skipTrailingSlashRedirect: true,
  serverExternalPackages: ['mongodb'],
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
