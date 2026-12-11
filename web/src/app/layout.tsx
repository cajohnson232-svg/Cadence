import type { Metadata, Viewport } from "next";
import "./globals.css";

// A private application: search engines are asked not to list any of it.
export const metadata: Metadata = {
  title: "Cadence", description: "Scheduling for emergency medicine residencies", robots: { index: false, follow: false },
  // added to a phone's home screen, it opens full screen like an app
  appleWebApp: { capable: true, title: "Cadence", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

// Phones and tablets draw the page at their own width (never a shrunken desktop page), using the whole screen
// including the area around a notch or rounded corners; the pages pad themselves with the safe-area insets.
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#ffffff" }, { media: "(prefers-color-scheme: dark)", color: "#ffffff" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
