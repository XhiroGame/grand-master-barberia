"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Download, FileText, X } from "lucide-react";
import type { Appointment } from "@/lib/types";
import { formatDateTimeSpanish } from "@/lib/datetime";
import { APPOINTMENT_STATUS_META, formatCurrencyCOP } from "@/lib/status";

interface ReceiptPreviewModalProps {
  appointment: Appointment | null;
  onClose: () => void;
  onConfirmPayment?: (appt: Appointment) => Promise<void> | void;
}

export default function ReceiptPreviewModal({
  appointment,
  onClose,
  onConfirmPayment,
}: ReceiptPreviewModalProps) {
  const [imgError, setImgError] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setImgError(false);
    setConfirming(false);
  }, [appointment]);

  if (!appointment || !appointment.payment_receipt_url) return null;

  const url = appointment.payment_receipt_url;
  const isPdf =
    url.toLowerCase().endsWith(".pdf") ||
    url.startsWith("data:application/pdf") ||
    (appointment.payment_receipt_name || "").toLowerCase().endsWith(".pdf");

  const downloadName =
    appointment.payment_receipt_name ||
    `comprobante-${appointment.booking_code}.${isPdf ? "pdf" : "jpg"}`;

  async function handleConfirm() {
    if (!appointment || !onConfirmPayment) return;
    setConfirming(true);
    try {
      await onConfirmPayment(appointment);
      onClose();
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#d4af37]/40 bg-white shadow-xs shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums rounded bg-[#d4af37]/15 px-2 py-0.5 text-xs font-bold text-[#9a7414]">
                {appointment.booking_code}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  APPOINTMENT_STATUS_META[appointment.status].badgeClass
                }`}
              >
                {APPOINTMENT_STATUS_META[appointment.status].label}
              </span>
            </div>
            <h3 className="mt-1 truncate text-base font-semibold text-[#18181b]">
              {appointment.client_name} · {formatCurrencyCOP(appointment.payment_amount)} ({appointment.payment_method})
            </h3>
            <p className="tabular-nums text-xs text-[#64625a]">
              {appointment.service_name} · {formatDateTimeSpanish(appointment.start_datetime)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#64625a] hover:bg-stone-200/80 hover:text-[#18181b]"
            aria-label="Cerrar visor"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 overflow-y-auto bg-[#f6f5f2] p-3 sm:p-4">
          {isPdf ? (
            <div className="space-y-3">
              <iframe
                src={url}
                title="Comprobante PDF"
                className="h-[60vh] w-full rounded-xl border border-stone-200 bg-white"
              />
              <div className="flex items-center justify-center gap-2 text-xs text-[#64625a]">
                <FileText className="h-4 w-4 text-[#d4af37]" />
                <span>{downloadName}</span>
              </div>
            </div>
          ) : imgError ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-12 text-center">
              <AlertCircle className="h-8 w-8 text-amber-700" />
              <p className="mt-3 text-sm font-semibold text-amber-800">
                No se pudo mostrar este comprobante antiguo
              </p>
              <p className="mt-1 max-w-md text-xs text-amber-900/80">
                Este archivo pertenecía a una prueba previa al respaldo en base de datos. Los nuevos comprobantes subidos por los clientes quedan guardados permanentemente.
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={`Comprobante de ${appointment.client_name}`}
                onError={() => setImgError(true)}
                className="max-h-[64vh] w-auto max-w-full rounded-xl border border-stone-200 object-contain shadow-lg"
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 bg-white shadow-xs px-4 py-3 sm:px-5">
          <a
            href={url}
            download={downloadName}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-2 text-xs font-medium text-[#18181b] hover:border-[#d4af37]/50 hover:text-[#9a7414]"
          >
            <Download className="h-3.5 w-3.5" />
            Descargar
          </a>

          <div className="flex flex-wrap items-center gap-2">
            {appointment.status === "pending_review" && onConfirmPayment && (
              <button
                type="button"
                disabled={confirming}
                onClick={handleConfirm}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {confirming ? "Confirmando..." : "Confirmar pago y cita"}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
