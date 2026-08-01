import type { NextConfig } from "next";

// Dev builds go to .next (gitignored); the production static export goes to dist/ (Firebase hosting).
// Kept separate so `npm run dev` never clobbers the deploy export or breaks on its missing build manifests.
// Export mode is off in dev so dynamic routes like /invoice/[id] render on demand (production rewrites handle them).
const nextConfig: NextConfig = {
  devIndicators: false,
  output: process.env.NODE_ENV === 'development' ? undefined : 'export',
  distDir: process.env.EXPORT_DIR === '1' ? 'dist' : '.next',
  trailingSlash: true,
};

export default nextConfig;
