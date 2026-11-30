/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Swagger UI (/api/docs) and its "Try it out" calls reach the API through the web app, so they also work in
  // production where only the web port is exposed. Next's own /api routes (session, backend proxy) match first.
  async rewrites() {
    const api = process.env.API_URL ?? 'http://api:3001';
    return { fallback: [{ source: '/api/:path*', destination: `${api}/api/:path*` }] };
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};
export default nextConfig;
