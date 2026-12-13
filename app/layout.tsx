import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { AppNavigation } from "@/components/AppNavigation";
import { AppSpeedInsights } from "@/components/AppSpeedInsights";
import { ServiceWorkerRegistration } from "@/components/ServiceWorkerRegistration";
import { NavigationHistory } from "@/lib/navigation-history";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ToastProvider } from "@/components/ui/toast";
import { UnlockToast } from "@/components/achievements/UnlockToast";
import { IntroductionGate } from "@/components/introduction/IntroductionGate";
import { getAccountShell } from "@/lib/auth/account";
import { TITLE_TEMPLATE } from "@/lib/page-title";
import { isDemoMode } from "@/lib/supabase/project-guard";
import { appearanceCookieName, defaultThemeId, defaultThemePreferences, parseAppearanceCookie, themeStyleSheet } from "@/lib/theme-registry";
import "./globals.css";

const themeCss = themeStyleSheet();
const satoshi = localFont({
  src: "../public/assets/fonts/satoshi-variable.woff2",
  variable: "--font-satoshi",
  weight: "300 900",
  display: "swap",
});

// Browser titles follow "Page Name - Show Tracker" (lib/page-title.ts): each page or segment layout names itself and
// this template adds the suffix; the default is only for an address that names nothing. Link previews are one generic
// card for every address, signed in or not (DEC-395, SEC-034): no page adds Open Graph or Twitter fields of its own,
// and the image is app/opengraph-image.png. A signed-out crawler only ever reaches the sign-in page and the public
// privacy policy and terms of service (proxy.ts), never member content.
// Demo Mode (TD-01b) names itself as the public demo, with its own install identity (public/assets/demo.webmanifest).
const demo = isDemoMode();
const applicationName = demo ? "Show Tracker Demo" : "EDM Adoption Clinic Show Tracker";
const description = demo
  ? "A public demo of Show Tracker with fictional shows, members, merch and recaps."
  : "Shows, RSVPs, new music, merch and yearly recaps for the EDM Adoption Clinic.";

export const metadata: Metadata = {
  title: { default: applicationName, template: TITLE_TEMPLATE },
  description,
  // A private, members-only application: never indexed (with the X-Robots-Tag header and robots.txt).
  robots: { index: false, follow: false },
  openGraph: { type: "website", siteName: applicationName, title: "Show Tracker", description, locale: "en_US" },
  twitter: { card: "summary_large_image", title: "Show Tracker", description },
  keywords: ["EDM", "shows", "events", "RSVP", "music", "concerts"], // change to your own keywords
  authors: [{ name: "EDM Adoption Clinic" }], // change to your own authors
  creator: "EDM Adoption Clinic", // change to your own creator
  publisher: "EDM Adoption Clinic", // change to your own publisher
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/assets/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/assets/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/assets/favicon.ico', sizes: 'any' }
    ],
    apple: [
      { url: '/assets/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }
    ],
    other: [
      { url: '/assets/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/assets/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' }
    ]
  },
  manifest: demo ? '/assets/demo.webmanifest' : '/assets/site.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: applicationName // change to your own title
  },
  other: {
    'mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-status-bar-style': 'default',
    'apple-mobile-web-app-title': applicationName, // change to your own title
    'application-name': applicationName, // change to your own title
    'msapplication-TileColor': '#1f2937',
    'msapplication-config': '/browserconfig.xml'
  }
};

export const viewport: Viewport = {
  width: 'device-width',
  viewportFit: 'cover',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#1f2937' },
    { media: '(prefers-color-scheme: dark)', color: '#1f2937' }
  ]
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The proxy keeps this cookie consistent with the session (lib/supabase/proxy.ts), so the document is
  // rendered with the signed-in member's appearance: no script, no hidden body, no theme change after paint.
  const [cookieStore, { member, introduction }] = await Promise.all([cookies(), getAccountShell()])
  const account = parseAppearanceCookie(cookieStore.get(appearanceCookieName)?.value)
  const { theme_id, appearance_mode } = account?.preferences ?? defaultThemePreferences
  return (
    <html lang="en" data-color-theme={theme_id ?? defaultThemeId} data-appearance={appearance_mode}>
      <head>
        <style>{themeCss}</style>
      </head>
      <body className={`${satoshi.variable} font-sans antialiased`}>
        <ThemeProvider initialPreferences={account?.preferences ?? null}>
          <AppNavigation member={member} copyrightYear={new Date().getFullYear()}>
            <ToastProvider>
              {children}
              {member && <UnlockToast />}
              {/* MAINT-16: only an account never offered the one-time introduction mounts its gate. */}
              {introduction === 'pending' && <IntroductionGate />}
            </ToastProvider>
          </AppNavigation>
        </ThemeProvider>
        <ServiceWorkerRegistration />
        <NavigationHistory />
        <AppSpeedInsights />
      </body>
    </html>
  );
}
