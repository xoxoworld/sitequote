import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "sitequote",
  description: "건설 견적 · 공정 관리",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
