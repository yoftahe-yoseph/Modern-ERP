import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, Public_Sans, IBM_Plex_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-public-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-ibm-plex-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Enterprise ERP — Ethiopia First, Global Ready',
  description:
    'Modular Enterprise Resource Planning platform built Ethiopia-first and global-ready with granular RBAC, multi-tenant isolation, workflow approvals, and audit compliance.',
  openGraph: {
    title: 'Enterprise ERP — Ethiopia First, Global Ready',
    description:
      'Modular Enterprise Resource Planning platform built Ethiopia-first and global-ready with granular RBAC, multi-tenant isolation, workflow approvals, and audit compliance.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Enterprise ERP — Ethiopia First, Global Ready',
    description:
      'Modular Enterprise Resource Planning platform built Ethiopia-first and global-ready with granular RBAC, multi-tenant isolation, workflow approvals, and audit compliance.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${publicSans.variable} ${ibmPlexMono.variable}`}
      suppressHydrationWarning
    >
      <body
        className="min-h-screen bg-slate-50 text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-900 dark:bg-slate-950 dark:text-slate-100 dark:selection:bg-blue-900/60 dark:selection:text-blue-100"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
