import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-cormorant",
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
});

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title: "Grand Master · Barbería · Agendamiento de Citas",
  description:
    "Sistema profesional de agendamiento QR, disponibilidad, bloqueos de horario y gestión de citas de Grand Master Barbería.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Grand Master",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${cormorant.variable} ${jakarta.variable}`}>
      <body className="min-h-screen bg-[#0a0a0b] text-[#f5f2eb] antialiased selection:bg-[#d4af37]/30 selection:text-[#f5f2eb]">
        {children}
      </body>
    </html>
  );
}

