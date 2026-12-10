import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  env: {
    // 保留给旧版房主中转模式；房间码新架构下前端直接连接同源 WebSocket
    NEXT_PUBLIC_RELAY_URL: process.env.NEXT_PUBLIC_RELAY_URL || "",
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  skipTrailingSlashRedirect: true,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
