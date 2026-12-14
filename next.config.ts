import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
    agentUpgrade: "security",
    // The shadcn components import from the radix-ui barrel; lucide-react is already on Next's own list.
    optimizePackageImports: ["radix-ui"],
  },
  cacheComponents: true,
  // `/settings/connections` and `/settings/llm-providers` open their first page; a page that redirects as it renders fails instant validation.
  redirects: async () => [
    { source: "/settings/connections", destination: "/settings/connections/repositories", permanent: false },
    { source: "/settings/llm-providers", destination: "/settings/llm-providers/openrouter", permanent: false },
  ],
  partialPrefetching: true,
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
