import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  // Turns the /_next/image endpoint off, so the server never fetches or decodes an image for a visitor
  images: {
    unoptimized: true,
  },
  //eslint-disable-next-line @typescript-eslint/require-await
  async rewrites() {
    return [
      {
        source: '/sitemap.xml',
        destination: '/api/sitemap',
      },
    ]
  },
}

export default nextConfig
