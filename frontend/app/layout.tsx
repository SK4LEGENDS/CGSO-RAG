import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, JetBrains_Mono } from "next/font/google";
import { AuthProvider } from "@/context/auth-context";
import { ToastProvider } from "@/components/ui/toast";
import { THEME_BOOT_SCRIPT } from "@/lib/theme-script";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "CGSO-RAG — Retrieve only when it matters",
    template: "%s · CGSO-RAG",
  },
  description:
    "A confidence-gated retrieval-augmented generation system: it classifies each query, scores its own answer confidence from external signals, and chooses when to retrieve, verify, or regenerate.",
  applicationName: "CGSO-RAG",
  keywords: [
    "RAG",
    "retrieval-augmented generation",
    "confidence estimation",
    "self-optimizing",
    "research",
  ],
  openGraph: {
    title: "CGSO-RAG — Retrieve only when it matters",
    description:
      "Confidence-gated RAG: it measures its own answer confidence and decides whether to accept, re-retrieve, verify, or regenerate.",
    type: "website",
    url: siteUrl,
    siteName: "CGSO-RAG",
  },
};

export const viewport: Viewport = {
  themeColor: "#14213D",
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${fraunces.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Sets data-theme before first paint; the root element's attribute is expected to differ from the server render. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-cream font-sans text-navy antialiased">
        <noscript>
          <style>{`.reveal{opacity:1 !important;transform:none !important}`}</style>
        </noscript>
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
