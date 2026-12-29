import type { NextConfig } from "next";

// Every screen shows live data, so page caching is left off.
const nextConfig: NextConfig = {
  redirects: async () => [
    { source: "/records", destination: "/records/vendors", permanent: false },
    { source: "/data", destination: "/records/vendors", permanent: false }, // the old address of this screen
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
