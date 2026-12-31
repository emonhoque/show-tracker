import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { AppNavigation } from "@/components/AppNavigation";
import { AppSpeedInsights } from "@/components/AppSpeedInsights";
import { ServiceWorkerRegistration } from "@/components/ServiceWorkerRegistration";
import { InstalledZoomGuard } from "@/components/InstalledZoomGuard";
import { NavigationHistory } from "@/lib/navigation-history";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ToastProvider } from "@/components/ui/toast";
import { NotificationsProvider, NotificationToasts } from "@/components/notifications/NotificationsProvider";
import { UnlockToast } from "@/components/achievements/UnlockToast";
import { IntroductionGate } from "@/components/introduction/IntroductionGate";
import { IntroductionStatusProvider } from "@/components/introduction/IntroductionStatus";
import { InstallCapture } from "@/components/install/InstallCapture";
import { LaunchSplash } from "@/components/launch-splash/LaunchSplash";
import { OfflineNotice } from "@/components/offline/OfflineNotice";
import { OfflineSync } from "@/components/offline/OfflineSync";
import { getAccountShell } from "@/lib/auth/account";
import { readUnreadCount } from "@/lib/notifications/unread.server";
import { DeviceChoices } from "@/components/DeviceChoices";
import { AnswerMemory } from "@/lib/page-answers";
import { AdminStatusProvider } from "@/components/account/AccountStatus";
import { exploreAvailable } from "@/lib/explore/load";
import { ActivityNote } from "@/components/ActivityNote";
import { FeatureSync } from "@/components/features/FeatureSync";
import { FeatureVisibilityProvider } from "@/components/features/FeatureVisibility";
import { LinkServicesProvider } from "@/components/links/LinkServices";
import { ExploreAvailabilityProvider } from "@/components/explore/ExploreAvailability";
import { BRAND_ICONS, STARTUP_IMAGES } from "@/lib/brand/assets";
import { TALLY_TILE } from "@/lib/brand/tally";
import { DEMO_PUBLIC_ORIGIN } from "@/lib/demo/public-site";
import { launchTarget } from "@/lib/companion/launch";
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
// Demo Mode only (FC-054): the link preview names the demo's public address and its image there. On a Vercel Preview build
// Next.js resolves app/opengraph-image.png against the protected branch URL even with a metadataBase, so the demo states
// its image explicitly (an image given here takes precedence over the file at the same level). Production gives none of
// this and keeps the file convention exactly as before.
const demoPreviewImage = { url: `${DEMO_PUBLIC_ORIGIN}/opengraph-image.png`, width: 1200, height: 630, type: "image/png", alt: "Show Tracker for the EDM Adoption Clinic" };

export const metadata: Metadata = {
  title: { default: applicationName, template: TITLE_TEMPLATE },
  description,
  // A private, members-only application: never indexed (with the X-Robots-Tag header and robots.txt).
  robots: { index: false, follow: false },
  ...(demo ? { metadataBase: new URL(DEMO_PUBLIC_ORIGIN) } : {}),
  openGraph: {
    type: "website", siteName: applicationName, title: "Show Tracker", description, locale: "en_US",
    ...(demo ? { url: DEMO_PUBLIC_ORIGIN, images: [demoPreviewImage] } : {}),
  },
  twitter: { card: "summary_large_image", title: "Show Tracker", description, ...(demo ? { images: [demoPreviewImage] } : {}) },
  keywords: ["EDM", "shows", "events", "RSVP", "music", "concerts"], // change to your own keywords
  authors: [{ name: "EDM Adoption Clinic" }], // change to your own authors
  creator: "EDM Adoption Clinic", // change to your own creator
  publisher: "EDM Adoption Clinic", // change to your own publisher
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  // The Tally identity (DEC-500): versioned files generated by scripts/generate-brand-assets.mjs (lib/brand/assets.ts).
  // Browsers that read SVG favicons take the pixel-fitted SVG; the rest take a PNG or the ICO. Launcher icons are in the
  // web manifests.
  icons: {
    icon: [
      { url: BRAND_ICONS.faviconSvg, type: 'image/svg+xml' },
      { url: BRAND_ICONS.favicon32, sizes: '32x32', type: 'image/png' },
      { url: BRAND_ICONS.favicon16, sizes: '16x16', type: 'image/png' },
      { url: BRAND_ICONS.faviconIco, sizes: '16x16 32x32 48x48' }
    ],
    apple: [
      { url: BRAND_ICONS.appleTouch, sizes: '180x180', type: 'image/png' }
    ]
  },
  manifest: demo ? '/assets/demo.webmanifest' : '/assets/site.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: applicationName, // change to your own title
    // iOS and iPadOS startup screens: the mark on white or on the launcher tile's colour, one image per screen size,
    // orientation and appearance. iOS reads them only when the app is added to the Home Screen.
    startupImage: STARTUP_IMAGES.map(({ url, media }) => ({ url, media }))
  },
  other: {
    'mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-status-bar-style': 'default',
    'apple-mobile-web-app-title': applicationName, // change to your own title
    'application-name': applicationName, // change to your own title
    'msapplication-TileColor': TALLY_TILE,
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
  const [cookieStore, { member, introduction, companion, readAt, access, exploreEnabled, features, off, links }, unread] = await Promise.all([cookies(), getAccountShell(), readUnreadCount()])
  // Explore is offered only when an administrator turned it on and a guide exists for this member; off, the guide catalog is not even consulted.
  const exploreOffered = Boolean(member) && exploreEnabled && exploreAvailable(access?.administrator === true)
  const account = parseAppearanceCookie(cookieStore.get(appearanceCookieName)?.value)
  const { theme_id, appearance_mode } = account?.preferences ?? defaultThemePreferences
  // The shell read the account's saved appearance itself; when the cookie agrees, the browser need not confirm it again.
  const saved = member?.preferences
  const accountConfirmed = Boolean(saved && account?.preferences
    && saved.theme_id === account.preferences.theme_id && saved.appearance_mode === account.preferences.appearance_mode)
  return (
    <html lang="en" data-color-theme={theme_id ?? defaultThemeId} data-appearance={appearance_mode}>
      <head>
        <style>{themeCss}</style>
        {/* FC-054: keeps Chromium's install prompt if it fires before the app's scripts load (lib/install/client.ts). */}
        <script src="/install-capture.js" async />
      </head>
      <body className={`${satoshi.variable} font-sans antialiased`}>
        {/* FT-0273: the installed app's launch animation; hidden unless the first document of a home-screen launch (lib/launch-splash). */}
        <LaunchSplash holdPossible={Boolean(member) && launchTarget(companion, new Date(readAt)) !== null} />
        <DeviceChoices />
        <AnswerMemory account={member?.id ?? null} />
        <ThemeProvider initialPreferences={account?.preferences ?? null} accountConfirmed={accountConfirmed}>
          <ExploreAvailabilityProvider available={exploreOffered}>
          <AdminStatusProvider access={access}>
          {/* FT-0384: the optional features this member hides, known before anything of theirs is drawn. */}
          <FeatureVisibilityProvider initial={features} off={off}>
          {/* What an administrator turns on or off, and their own previews, reach a page that is already open. Demo Mode has one device only. */}
          {member && !demo && <FeatureSync administrator={access?.administrator === true} />}
          {/* FT-0416: when the member last used the app, for administrators and their own export. */}
          {member && !demo && <ActivityNote />}
          {/* FT-0286: the music service and the maps app the member wants first. */}
          <LinkServicesProvider initial={links}>
          {/* FT-0227: the unread count for the account menu. Off for a signed-out visitor and in Demo Mode (no notifications there). */}
          <NotificationsProvider enabled={Boolean(member) && !demo} unread={unread} readAt={readAt}>
          <AppNavigation member={member} companion={companion} renderedAt={readAt} copyrightYear={new Date().getFullYear()} exploreAvailable={exploreOffered}>
            <ToastProvider>
              <IntroductionStatusProvider status={introduction}>
                {children}
              </IntroductionStatusProvider>
              {member && <UnlockToast />}
              {member && !demo && <NotificationToasts />}
              {/* MAINT-16: only an account never offered the one-time introduction mounts its gate. */}
              {introduction === 'pending' && <IntroductionGate />}
            </ToastProvider>
          </AppNavigation>
          </NotificationsProvider>
          </LinkServicesProvider>
          </FeatureVisibilityProvider>
          </AdminStatusProvider>
          </ExploreAvailabilityProvider>
        </ThemeProvider>
        <ServiceWorkerRegistration />
        <InstalledZoomGuard />
        {/* FT-0275: keeps this device's read-only offline copy current, and says so when the connection drops. */}
        <OfflineSync signedIn={Boolean(member)} />
        {member && <OfflineNotice />}
        <InstallCapture />
        <NavigationHistory />
        <AppSpeedInsights />
      </body>
    </html>
  );
}
