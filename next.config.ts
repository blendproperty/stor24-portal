import type { NextConfig } from "next";
import { contentSecurityPolicy } from "./src/lib/content-security-policy";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy(),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Node loads ExcelJS for server exports without bundling its optional S3 reader.
  serverExternalPackages: ["exceljs"],
  // Two 6 MiB ID pages plus multipart overhead; the route also enforces its own streamed cap.
  experimental: { proxyClientMaxBodySize: "13mb" },
  poweredByHeader: false,
  async redirects() {
    return [{ source: "/operations/merchandise/pos", destination: "/pos/merchandise", permanent: false }];
  },
  async headers() {
    return [
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
      },
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: "/access/capture/:path*",
        headers: [
          ...securityHeaders.map(header => header.key === "Permissions-Policy" ? { ...header, value: "camera=(self), microphone=(), geolocation=()" } : header.key === "Referrer-Policy" ? { ...header, value: "no-referrer" } : header),
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
        ],
      },
      {
        source: "/my",
        headers: securityHeaders.map(header => header.key === "Permissions-Policy" ? { ...header, value: "camera=(self), microphone=(), geolocation=()" } : header),
      },
      {
        source: "/identity",
        // Authenticated ID previews use short-lived browser blob URLs, never the shared image optimiser.
        headers: securityHeaders.map(header => header.key === "Content-Security-Policy"
          ? { ...header, value: header.value.replace("img-src 'self' data: https:", "img-src 'self' blob: data: https:") }
          : header),
      },
    ];
  },
};

export default nextConfig;
