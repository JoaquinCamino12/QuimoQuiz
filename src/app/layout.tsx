import type { Metadata, Viewport } from 'next';
import { PT_Sans } from 'next/font/google';
import './globals.css';
import { cn } from '@/lib/utils';
import { Toaster } from "@/components/ui/toaster"
import { FirebaseClientProvider } from '@/firebase';
import PwaRegister from '@/components/PwaRegister';
import { ThemeProvider } from "@/components/ThemeProvider"
import { ThemeToggle } from "@/components/ThemeToggle"
import SoundToggle from '@/components/SoundToggle';
import InstallPrompt from '@/components/InstallPrompt';

const ptSans = PT_Sans({
  subsets: ['latin'],
  weight: ['400', '700'],
  display: 'swap',
  variable: '--font-pt-sans',
});

export const metadata: Metadata = {
  title: 'Quimo-Quiz Global',
  description: 'Pon a prueba tus conocimientos con Quimo-Quiz Global: trivia rápida, modo supervivencia y duelos 1 vs 1 en tiempo real.',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'Quimo-Quiz Global',
    description: 'Trivia rápida, modo supervivencia y duelos 1 vs 1 en tiempo real.',
    type: 'website',
    locale: 'es_ES',
  },
};

export const viewport: Viewport = {
  themeColor: '#0d6e8c',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="h-full" suppressHydrationWarning>
      <body className={cn(ptSans.variable, "font-body antialiased h-full", "bg-background text-foreground")}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <FirebaseClientProvider>
            <div className="absolute top-4 right-4 z-50 flex items-center gap-1 md:fixed md:bottom-4 md:right-4 md:top-auto">
              <SoundToggle />
              <ThemeToggle />
            </div>
            {children}
          </FirebaseClientProvider>
          <PwaRegister />
          <InstallPrompt />
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
