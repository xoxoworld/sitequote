import type { Metadata } from "next";
import { IBM_Plex_Sans_KR } from "next/font/google";
import "./globals.css";

const plex = IBM_Plex_Sans_KR({ weight: ["400", "500", "700"], preload: false, display: "swap" });

export const metadata: Metadata = {
  title: "sitequote",
  description: "건설 견적 · 공정 관리",
  openGraph: { type: "website", siteName: "sitequote", locale: "ko_KR" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={plex.className}>
      <body>{children}</body>
    </html>
  );
}
