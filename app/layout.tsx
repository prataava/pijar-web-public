import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pijar Web — Browser",
  description:
    "Login Pijar Sekolah (SMA Spergi Cikini Jakarta) dibuka di dalam halaman lewat reverse proxy same-origin.",
};

export const viewport: Viewport = {
  themeColor: "#202124",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id">
      <head>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      </head>
      <body>{children}</body>
    </html>
  );
}
