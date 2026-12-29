import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { SmoothScrollProvider } from '@/components/smooth-scroll-provider';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : 'http://localhost:3001'
  ),
  title: 'Atlantium — Tu estudio, por fin en orden',
  description:
    'Planifica tu semana, organiza tus tareas, estudia con enfoque Pomodoro, colabora en tus aulas y lee tus PDFs sin conexión. Descarga Atlantium gratis para Windows y macOS.',
  icons: {
    icon: '/favicon.svg',
    apple: '/logo.svg',
  },
  openGraph: {
    title: 'Atlantium — Tu estudio, por fin en orden',
    description:
      'La app de escritorio todo en uno para estudiantes. Descarga directa para Windows y macOS.',
    locale: 'es_ES',
    type: 'website',
    images: [{ url: '/screenshots/inicio.png', width: 1440, height: 900, alt: 'Atlantium Inicio' }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={inter.variable}>
      <body className="font-sans antialiased">
        <SmoothScrollProvider>{children}</SmoothScrollProvider>
      </body>
    </html>
  );
}
