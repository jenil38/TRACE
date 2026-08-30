/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Emits .next/standalone so the Docker runner stage ships a ~40 MB image
  // instead of the full node_modules tree.
  output: "standalone",
  transpilePackages: ["three"],
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "@react-three/drei"],
  },
};

export default nextConfig;
