"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { ArrowLeft, Check, Copy, Printer, Scissors } from "lucide-react";
import type { WorkingHour } from "@/lib/types";
import { formatWorkingHoursSummary } from "@/lib/datetime";

export default function QrPage() {
  const [bookingUrl, setBookingUrl] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [hoursSummary, setHoursSummary] = useState(
    "Lun – Dom · 8:00 a. m. a 7:00 p. m."
  );

  useEffect(() => {
    const url = `${window.location.origin}/`;
    setBookingUrl(url);
    QRCode.toDataURL(url, {
      width: 320,
      margin: 2,
      color: {
        dark: "#0a0a0b",
        light: "#f5f2eb",
      },
    })
      .then(setQrDataUrl)
      .catch(() => {});

    fetch("/api/availability", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { workingHours?: WorkingHour[] }) => {
        if (data.workingHours && data.workingHours.length > 0) {
          setHoursSummary(formatWorkingHoursSummary(data.workingHours));
        }
      })
      .catch(() => {});
  }, []);

  async function handleCopy() {
    if (!bookingUrl) return;
    await navigator.clipboard.writeText(bookingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="min-h-screen bg-[#f6f5f2] px-4 py-8 text-[#18181b]">
      <div className="mx-auto max-w-lg">
        <div className="no-print mb-6 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-[#64625a] hover:text-[#9a7414]"
          >
            <ArrowLeft className="h-4 w-4" />
            Volver al agendamiento
          </Link>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/35 px-3 py-2 text-xs font-medium text-[#9a7414] hover:bg-[#e6e4dc]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copiado" : "Copiar enlace"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-3 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-[#d4af37]/45 bg-white p-8 text-center shadow-xl">
          <div className="mx-auto h-32 w-48 overflow-hidden rounded-2xl border border-[#d4af37]/45 bg-[#141417] shadow-md">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/grandmaster-logo.jpg"
              alt="GrandMaster Logo"
              className="h-full w-full object-cover"
            />
          </div>
          <h1 className="font-display mt-4 text-4xl font-black tracking-wider text-[#09090b]">
            GRANDMASTER
          </h1>
          <p className="mt-0.5 text-[11px] font-semibold tracking-[0.2em] text-[#9a7414] uppercase">
            Calidad · Estilo · Elegancia
          </p>
          <p className="mt-1 text-xs text-[#64625a]">Barbería · Jhonatan Mier</p>
          <p className="mt-2 text-sm font-medium text-[#9a7414]">
            Escanea el código QR para agendar tu cita
          </p>

          <div className="mx-auto mt-6 inline-block rounded-2xl border-2 border-[#d4af37]/60 bg-[#f5f2eb] p-4">
            {qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrDataUrl}
                alt="Código QR de agendamiento"
                className="h-64 w-64"
              />
            ) : (
              <div className="h-64 w-64 animate-pulse rounded bg-neutral-200" />
            )}
          </div>

          <p className="mt-5 text-xs text-[#64625a]">
            {hoursSummary}
          </p>
          <p className="mt-1 text-xs font-medium text-[#9a7414]">
            Apunta la cámara de tu celular al código QR para reservar
          </p>
          {bookingUrl && (
            <p className="no-print mt-3 break-all text-[11px] text-[#64625a]/75">
              Enlace activo: {bookingUrl}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

