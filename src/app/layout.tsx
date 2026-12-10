import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "天九2.18",
  description: "天九2.18",
  keywords: ["天九", "卡牌游戏"],
  openGraph: {
    title: "天九2.18",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "天九2.18",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const relayUrl = (process.env.NEXT_PUBLIC_RELAY_URL || '').trim();
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 构建时注入中继服务器地址；静态导出后仍可在浏览器读取 */}
        <meta name="tianjiu-relay-url" content={relayUrl} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
      </body>
    </html>
  );
}
