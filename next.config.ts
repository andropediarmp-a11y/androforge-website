import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";

const productionSupabaseUrl = "https://vsvdbddjllgflnmzqabp.supabase.co";

const documentPolicy = (ancestors: "'none'" | "'self'") =>
  `frame-ancestors ${ancestors}; object-src 'none'; base-uri 'self'`;

const config: NextConfig = {
  experimental: {
    // Cached Turbopack state can trigger repeated full reloads after a dev restart.
    turbopackFileSystemCacheForDev: false,
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: documentPolicy("'none'") },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    }, {
      source: "/realm-explorer/index.html",
      headers: [{ key: "Content-Security-Policy", value: documentPolicy("'self'") }],
    }, {
      source: "/:asset((?!api/|_next/).+\\.(?:avif|gif|ico|jpe?g|png|svg|webp|ttf|woff2?|mp3|ogg|wav))",
      headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
    }, {
      source: "/realm-explorer/assets/:asset([\\w-]+\\.(?:js|css|json))",
      headers: [{ key: "Cache-Control", value: "public, max-age=300" }],
    }];
  },
};
export default function nextConfig(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD || phase === PHASE_PRODUCTION_SERVER) {
    for (const name of ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"]) {
      const url = process.env[name]?.trim();
      if (url && url.replace(/\/$/, "") !== productionSupabaseUrl) {
        throw new Error(`${name} must point to the designated Supabase project at ${productionSupabaseUrl}.`);
      }
    }
  }
  return config;
}
