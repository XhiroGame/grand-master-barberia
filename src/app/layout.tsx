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
  themeColor: "#f6f5f2",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title: "GrandMaster · Barbería · Calidad, Estilo y Elegancia",
  description:
    "Sistema profesional de agendamiento QR, disponibilidad, bloqueos de horario y gestión de citas de GrandMaster Barbería.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "GrandMaster",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${cormorant.variable} ${jakarta.variable}`}>
      <body className="min-h-screen bg-[#f6f5f2] text-[#18181b] antialiased selection:bg-[#d4af37]/30 selection:text-[#18181b]">
        {children}
      </body>
    </html>
  );
}
