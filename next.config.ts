import { readFileSync } from "node:fs";
import type { NextConfig } from "next";
import { assertV2SupabaseEnv, isDemoMode } from "./lib/supabase/project-guard";
import { UI_KIT_ROOT } from "./lib/supabase/public-paths";
import { assertBlobConfigConsistent, trustedBlobHosts } from "./lib/blob-store";

// Fail `next dev` / `next build` unless all four modern Supabase variables
// are present, well-formed, and target one known V2 project (never V1).
assertV2SupabaseEnv("all");
if (!process.env.CRON_SECRET?.trim()) {
  throw new Error("CRON_SECRET is required to start or build Show Tracker V2");
}

// Blob store trust (DEC-076). All pictures are in one store. Stop
// only if a token for some other store is configured. Reads use the exact trusted host.
assertBlobConfigConsistent(process.env.BLOB_READ_WRITE_TOKEN);
const blobHosts = trustedBlobHosts();

// Demo Mode (TD-01b, demo/README.md). isDemoMode() fails the build on any incomplete or conflicting demo configuration.
// A demo build runs the synthetic database in-process (PGlite) from the snapshot `npm run build` prepares
// (demo/prepare.mjs); every other build replaces the engine with a stub, so production bundles never include it.
const demoBuild = isDemoMode();
const PGLITE_MODULES = ["@electric-sql/pglite", ...["pgcrypto", "uuid_ossp", "unaccent"].map((name) => `@electric-sql/pglite/contrib/${name}`)];

// The version `npm run build` stamps into the service worker (scripts/update-version.mjs): the same in every build worker, new for each
// build. The browser code carries it so that what one build kept on a device is never read by another (lib/kept/store.ts).
function buildTag(): string {
  try {
    return /const VERSION = '([^']+)'/.exec(readFileSync("public/sw.js", "utf8"))?.[1] ?? "";
  } catch {
    return ""; // a running server has its code already: only the build needs it
  }
}

function reportOnlyCsp(frameAncestors: "'none'" | "'self'") {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' data: blob: https://i.scdn.co ${blobHosts.map((host) => `https://${host}`).join(' ')} https://*.supabase.co`,
    // The Blob store: the offline copy keeps the saved shows' posters (FT-0275, lib/offline/store.ts).
    `connect-src 'self' https://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com ${blobHosts.map((host) => `https://${host}`).join(' ')}`,
    `frame-ancestors ${frameAncestors}`,
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

// Hostnames, other than localhost, that may load the development server's own resources (its hot-reload WebSocket and
// dev overlay) when a reverse proxy serves it, for example a private HTTPS name in front of `next dev`. Without the
// name the dev server answers those requests with 403, the page never hydrates and a sign-in form posts natively with
// `Origin: null` (the auth pages send `Referrer-Policy: no-referrer`), which the Server Actions origin check rightly
// refuses. Set per machine in the environment, never in this public file. Development only: ignored by `next build`
// and `next start`. It does not touch the Server Actions origin check.
const devOrigins = (process.env.NEXT_DEV_ALLOWED_ORIGINS ?? "").split(",").map((host) => host.trim()).filter(Boolean);

const nextConfig: NextConfig = {
  allowedDevOrigins: devOrigins,
  env: { NEXT_PUBLIC_BUILD_TAG: buildTag() },

  // Optimize for mobile and PWA
  
  // Enable Turbopack (default in Next.js 16)
  turbopack: demoBuild ? {} : {
    resolveAlias: Object.fromEntries(PGLITE_MODULES.map((name) => [name, "./lib/demo/pglite-disabled.ts"])),
  },

  ...(demoBuild ? {
    serverExternalPackages: ["@electric-sql/pglite"],
    outputFileTracingIncludes: {
      "/**": ["./demo/.build/snapshot.tgz", "./demo/.build/schema.json", "./node_modules/@electric-sql/pglite/dist/**/*"],
    },
  } : {
    // A regular build never ships the demo's synthetic snapshot, even when a local demo build left one behind.
    outputFileTracingExcludes: { "/**": ["./demo/.build/**/*"] },
  }),

  // Configure allowed image domains
  images: {
    // The demo's images are local synthetic artwork; serving them as-is spends none of the Hobby image allowance.
    unoptimized: demoBuild,
    // A stored picture is never replaced under the same address, so its optimized copies are kept 31 days, not Next's 4 hours:
    // Hobby allows 5,000 transformations a month (DR-564). A deleted picture's copy stays in the cache at most that long.
    minimumCacheTTL: 31 * 24 * 60 * 60,
    remotePatterns: [
      // The trusted shared Blob store, by exact host (lib/blob-store.ts).
      ...blobHosts.map((hostname) => ({
        protocol: 'https' as const,
        hostname,
        port: '',
        pathname: '/**',
      })),
      {
        protocol: 'https',
        hostname: 'i.scdn.co',
        port: '',
        pathname: '/**',
      },
    ],
  },

  // Page addresses renamed before member invitations (FC-048, QA-019): /my-profile became /profile and /members became
  // /member. Old links, bookmarks, installed shortcuts and sign-in return addresses keep working: every nested path and
  // its query string is carried over. These run before the proxy, so the new address is still signed-in only. API
  // routes are not renamed. /community is reserved for possible future use and has no page.
  // The three retired administration addresses go straight to their Settings page in one step, ahead of the general
  // rule (the first match wins); each destination checks administrator access itself, as the old pages did, and the
  // query string is carried (a destination value, here tab, replaces an incoming one, as the old pages did).
  async redirects() {
    return [
      { source: '/my-profile/badges/admin', destination: '/profile/settings/admin/badges', permanent: true },
      { source: '/my-profile/invitations/admin', destination: '/profile/settings/admin/registration?tab=invitations', permanent: true },
      { source: '/my-profile/settings/registration', destination: '/profile/settings/admin/registration', permanent: true },
      { source: '/my-profile', destination: '/profile', permanent: true },
      { source: '/my-profile/:path*', destination: '/profile/:path*', permanent: true },
      { source: '/members/:path*', destination: '/member/:path*', permanent: true },
    ]
  },

  // Add headers for better caching and security (P1-APP-13)
  async headers() {
    return [
      {
        // Baseline security headers on every response. CSP ships
        // Report-Only first (SECURITY.md) so a misconfigured directive
        // cannot break the app; tighten to enforced once the console is
        // clean in production.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          // A private application: nothing is indexed, whatever fetched it (DEC-395). robots.txt keeps
          // crawlers out; link-preview fetchers may read only the generic sign-in page metadata.
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          {
            key: 'Content-Security-Policy-Report-Only',
            value: reportOnlyCsp("'none'"),
          },
        ],
      },
      ...(process.env.NODE_ENV === 'development' ? [{
        source: `${UI_KIT_ROOT}/frame/:name`,
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy-Report-Only', value: reportOnlyCsp("'self'") },
        ],
      }] : []),
      {
        source: '/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        // The email-link page posts back to itself; `no-referrer` would send `Origin: null` with a form posted before
        // its scripts load, which the Server Actions origin check refuses. Nothing is sent to another origin.
        source: '/auth/confirm',
        headers: [{ key: 'Referrer-Policy', value: 'same-origin' }],
      },
      {
        // The address carries the version of the drawing (lib/achievements/medal-assets.ts): a phone never asks about a medal it has.
        source: '/achievements/medals/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Content-Security-Policy',
            // connect-src names the Blob store: the worker passes poster requests through (FT-0275, savedArtwork in public/sw.js).
            value: `default-src 'self'; script-src 'self'; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://*.supabase.co ${blobHosts.map((host) => `https://${host}`).join(' ')}; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com`,
          },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
