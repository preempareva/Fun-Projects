import type { NextConfig } from "next";

// The browser only ever talks to this origin; /api is forwarded to FastAPI, so the session
// cookie is first-party and there is no CORS to configure.
const api = process.env.TENDERBRIDGE_API_URL ?? "http://127.0.0.1:8012";

const config: NextConfig = {
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    }];
  },
  poweredByHeader: false,
};

export default config;
