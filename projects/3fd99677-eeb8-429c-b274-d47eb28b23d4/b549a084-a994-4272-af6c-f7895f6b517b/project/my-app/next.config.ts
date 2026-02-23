/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    turbopack: {
      root: "/workspace/project/my-app", // Absolute path to your project root
    },
  },
};

module.exports = nextConfig;