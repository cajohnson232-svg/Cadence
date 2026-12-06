import type { NextConfig } from "next";

// What a page may load: only this site's own scripts, styles, images and fonts, and it may only talk to and send forms
// to this site. Inline scripts stay allowed because Next.js writes its page data inline; scripts from anywhere else,
// plug-ins, a changed base address and forms posting elsewhere are refused. (The development server also needs eval.)
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Sent with every page. They tell browsers not to show the site inside another site's frame, not to guess
// file types, to send no address details to other sites, and (once on HTTPS) to always use HTTPS.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  // uploads of the previous schedule (.xlsx) go through a server action; the default limit is 1 MB
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
