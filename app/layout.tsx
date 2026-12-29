import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Providers } from "./providers";
import { Analytics } from "@vercel/analytics/next";
import { MainLayoutShell } from "./_components/MainLayoutShell";
import "@fontsource-variable/newsreader/standard.css";
import "@fontsource-variable/newsreader/standard-italic.css";
import "./globals.css";
import "./anthology.css";
import "./shelf.css";
import "./studio.css";
import "./home-responsive.css";

const deploymentHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || process.env.VERCEL_URL?.trim();
const siteUrl = process.env.SITE_URL?.trim() || (deploymentHost ? `https://${deploymentHost}` : 'http://localhost:7002');

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "AI Story",
  description: "Choose a world and shape what happens next. Write interactive fiction with AI, build your own worlds and listen to your stories.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <Analytics />
      <body
        className={`${GeistSans.variable} ${GeistMono.variable} antialiased`}
      >
        <Providers>
          <MainLayoutShell>{children}</MainLayoutShell>
        </Providers>
      </body>
    </html>
  );
}
