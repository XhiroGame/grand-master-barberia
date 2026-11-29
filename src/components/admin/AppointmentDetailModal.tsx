"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageCircle,
  Phone,
  X,
  XCircle,
} from "lucide-react";
import type { Appointment } from "@/lib/types";
import {
  buildWhatsAppCancellationMessage,
  buildWhatsAppUrl,
  formatDateTimeSpanish,
} from "@/lib/datetime";
import { APPOINTMENT_STATUS_META, formatCurrencyCOP } from "@/lib/status";

interface AppointmentDetailModalProps {
  appointment: Appointment | null;
  onClose: () => void;
  onUpdated: () => void;
  onOpenReceipt?: (appt: Appointment) => void;
}

const QUICK_CANCEL_REASONS = [
  "Inconveniente personal de última hora",
  "Emergencia o calamidad familiar",
  "Inconveniente laboral / logístico en la barbería",
  "Problema de salud del barbero",
];

export default function AppointmentDetailModal({
  appointment,
  onClose,
  onUpdated,
  onOpenReceipt,
}: AppointmentDetailModalProps) {
  const [currentAppt, setCurrentAppt] = useState<Appointment | null>(appointment);
  const [step, setStep] = useState<"detail" | "confirm_cancel" | "confirm_reject" | "cancelled_done">(
    "detail"
  );
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [whatsappMessage, setWhatsappMessage] = useState<string>("");
  const [whatsappUrl, setWhatsappUrl] = useState<string>("");
  const [slotFreed, setSlotFreed] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [autoWaQueued, setAutoWaQueued] = useState(false);
  const prevApptIdRef = useRef<number | null>(null);

  useEffect(() => {
    setCurrentAppt(appointment);
    const nextId = appointment?.id ?? null;
    if (nextId !== prevApptIdRef.current) {
      prevApptIdRef.current = nextId;
      setStep("detail");
      setReason("");
      setError(null);
      setSlotFreed(null);
      setCopied(false);
      setAutoWaQueued(false);

      if (appointment) {
        const origin =
          typeof window !== "undefined" ? `${window.location.origin}/` : "http://localhost:3000/";
        const msg = buildWhatsAppCancellationMessage(appointment.client_name, origin);
        setWhatsappMessage(msg);
        setWhatsappUrl(buildWhatsAppUrl(appointment.client_phone, msg));
      }
    }
  }, [appointment]);

  if (!currentAppt) return null;

  const statusMeta = APPOINTMENT_STATUS_META[currentAppt.status];
  const canBarberCancel =
    currentAppt.status === "confirmed" || currentAppt.status === "pending_review";
  const canReview = currentAppt.status === "pending_review";

  async function handleConfirmPayment() {
    if (!currentAppt) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/appointments/${currentAppt.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "confirm" }),
      });
      const data = (await res.json()) as {
        appointment?: Appointment;
        autoWhatsappQueued?: boolean;
        error?: string;
      };
      if (!res.ok || !data.appointment) {
        setError(data.error || "No se pudo confirmar la cita");
      } else {
        setCurrentAppt(data.appointment);
        setAutoWaQueued(Boolean(data.autoWhatsappQueued));
        onUpdated();
      }
    } catch {
      setError("Error de conexión al confirmar la cita.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRejectRequest() {
    if (!currentAppt) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/appointments/${currentAppt.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "reject",
          reason: reason.trim() || "Pago no verificado",
        }),
      });
      const data = (await res.json()) as { appointment?: Appointment; error?: string };
      if (!res.ok || !data.appointment) {
        setError(data.error || "No se pudo rechazar la solicitud");
      } else {
        setCurrentAppt(data.appointment);
        setStep("detail");
        onUpdated();
      }
    } catch {
      setError("Error de conexión al rechazar la solicitud.");
    } finally {
      setLoading(false);
    }
  }

  async function handleBarberCancelConfirm() {
    if (!currentAppt) return;
    if (reason.trim().length < 3) {
      setError("Ingresa el motivo de la cancelación antes de confirmar.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const bookingUrl =
        typeof window !== "undefined" ? `${window.location.origin}/` : "http://localhost:3000/";
      const res = await fetch(`/api/appointments/${currentAppt.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim(), bookingUrl }),
      });
      const data = (await res.json()) as {
        appointment?: Appointment;
        whatsappMessage?: string;
        whatsappUrl?: string;
        slotFreed?: boolean;
        error?: string;
      };
      if (!res.ok || !data.appointment) {
        if (res.status === 401) {
          setError("Tu sesión expiró al actualizar el servidor. Recarga la página e inicia sesión de nuevo.");
        } else {
          setError(data.error || "No se pudo cancelar la cita");
        }
      } else {
        setCurrentAppt(data.appointment);
        if (data.whatsappMessage) setWhatsappMessage(data.whatsappMessage);
        if (data.whatsappUrl) setWhatsappUrl(data.whatsappUrl);
        setSlotFreed(Boolean(data.slotFreed));
        setStep("cancelled_done");
        onUpdated();
      }
    } catch {
      setError("Error de conexión al cancelar la cita.");
    } finally {
      setLoading(false);
    }
  }

  async function handleOpenWhatsApp() {
    if (!currentAppt) return;
    // Open WhatsApp immediately in a new tab
    window.open(whatsappUrl, "_blank", "noopener,noreferrer");
    // Log notification in database
    try {
      const bookingUrl = `${window.location.origin}/`;
      const res = await fetch(`/api/appointments/${currentAppt.id}/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingUrl, markSent: true }),
      });
      const data = (await res.json()) as { appointment?: Appointment };
      if (data.appointment) {
        setCurrentAppt(data.appointment);
        onUpdated();
      }
    } catch {
      // Non-blocking audit update
    }
  }

  async function handleCopyMessage() {
    await navigator.clipboard.writeText(whatsappMessage);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleOpenConfirmedWhatsApp() {
    if (!currentAppt) return;
    const origin =
      typeof window !== "undefined" ? `${window.location.origin}/` : "http://localhost:3000/";
    const msg = [
      `Hola, ${currentAppt.client_name}.`,
      `Tu cita en GrandMaster Barbería quedó CONFIRMADA.`,
      `Código: ${currentAppt.booking_code}`,
      `Servicio: ${currentAppt.service_name || "Corte"}`,
      `Fecha y hora: ${formatDateTimeSpanish(currentAppt.start_datetime)}`,
      `⏱️ Importante: El barbero solamente esperará 5 minutos después de la hora agendada; si no llegas a tiempo, pierdes el turno.`,
      `Para consultar o reagendar tu cita ingresa a: ${origin}`,
    ].join("\n");
    const url = buildWhatsAppUrl(currentAppt.client_phone, msg);
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm">
      <div className="my-8 w-full max-w-lg rounded-2xl border border-[#d4af37]/35 bg-white shadow-xs p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums rounded bg-[#d4af37]/15 px-2 py-0.5 text-xs font-semibold text-[#9a7414]">
                {currentAppt.booking_code}
              </span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${statusMeta.badgeClass}`}>
                {statusMeta.label}
              </span>
            </div>
            <h2 className="font-display mt-2 text-2xl font-semibold text-[#18181b]">
              {currentAppt.client_name}
            </h2>
            <p className="text-xs text-[#64625a]">
              {currentAppt.service_name} · Barbero: {currentAppt.barber_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#64625a] hover:bg-stone-200/60 hover:text-[#18181b]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Step: Confirmation for Barber Cancel */}
        {step === "confirm_cancel" ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-purple-500/45 bg-purple-500/12 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-purple-700" />
                <div>
                  <h3 className="font-semibold text-purple-800">
                    Confirmar cancelación de cita
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-purple-100/85">
                    La cita cambiará a estado <strong>&ldquo;Cancelada por barbero&rdquo;</strong>, se conservará en el historial con fecha, hora y usuario responsable, y podrás notificar inmediatamente al cliente por WhatsApp.
                  </p>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#18181b]">
                Motivo de la cancelación *
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {QUICK_CANCEL_REASONS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReason(preset)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                      reason === preset
                        ? "border-[#d4af37] bg-[#d4af37]/20 text-[#9a7414]"
                        : "border-stone-200 bg-[#f6f5f2] text-[#64625a] hover:border-[#d4af37]/40"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Describe el motivo de la cancelación..."
                className="mt-2.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2.5 text-sm outline-none focus:border-[#d4af37]"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
              <button
                type="button"
                onClick={() => {
                  setStep("detail");
                  setError(null);
                }}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm text-[#18181b]/80 hover:bg-stone-200/60"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleBarberCancelConfirm}
                className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-purple-500 disabled:opacity-50"
              >
                {loading ? "Cancelando..." : "Confirmar cancelación"}
              </button>
            </div>
          </div>
        ) : step === "confirm_reject" ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-800">
              <p className="font-semibold">¿Rechazar solicitud pendiente de pago?</p>
              <p className="mt-1 text-xs text-red-800/80">
                El horario quedará libre para otros clientes y el registro permanecerá en el historial como Rechazada.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64625a]">
                Motivo del rechazo
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ej. Comprobante no coincide con el monto"
                className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2 text-sm outline-none focus:border-[#d4af37]"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
              <button
                type="button"
                onClick={() => setStep("detail")}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm text-[#18181b]/80 hover:bg-stone-200/60"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleRejectRequest}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {loading ? "Procesando..." : "Confirmar rechazo"}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {step === "cancelled_done" && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/12 p-3.5 text-xs text-emerald-800">
                <p className="font-semibold">
                  Cita marcada como &ldquo;Cancelada por barbero&rdquo; correctamente.
                </p>
                <p className="mt-1 text-emerald-800/85">
                  {slotFreed
                    ? "El horario fue liberado automáticamente porque no existe ningún otro bloqueo sobre esa franja."
                    : "El horario permanece no disponible porque existe un bloqueo activo en esa franja."}
                </p>
              </div>
            )}

            {/* Appointment Metadata */}
            <dl className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200 bg-[#f1f0ec] p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-[#64625a]">Horario</dt>
                <dd className="tabular-nums mt-0.5 font-medium text-[#9a7414]">
                  {formatDateTimeSpanish(currentAppt.start_datetime)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#64625a]">Teléfono / WhatsApp</dt>
                <dd className="tabular-nums mt-0.5 flex items-center gap-1.5 font-medium">
                  <Phone className="h-3.5 w-3.5 text-[#d4af37]" />
                  {currentAppt.client_phone}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#64625a]">Pago</dt>
                <dd className="mt-0.5 font-medium">
                  {formatCurrencyCOP(currentAppt.payment_amount)} · {currentAppt.payment_method}
                </dd>
                {currentAppt.payment_reference && (
                  <p className="text-xs text-[#64625a]">Ref. {currentAppt.payment_reference}</p>
                )}
              </div>
              <div>
                <dt className="text-xs text-[#64625a]">Estado de pago</dt>
                <dd className="mt-0.5 capitalize font-medium">
                  {currentAppt.payment_status === "verified"
                    ? "Verificado"
                    : currentAppt.payment_status === "pending"
                      ? "Pendiente de validación"
                      : currentAppt.payment_status === "rejected"
                        ? "Rechazado"
                        : "Reembolsado"}
                </dd>
              </div>
              {currentAppt.notes && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#64625a]">Notas del cliente</dt>
                  <dd className="mt-0.5 text-xs text-[#18181b]/90">{currentAppt.notes}</dd>
                </div>
              )}
              {currentAppt.payment_receipt_url && (
                <div className="sm:col-span-2 border-t border-stone-200 pt-3">
                  <dt className="text-xs font-medium text-[#9a7414]">
                    Comprobante de pago adjunto
                  </dt>
                  <dd className="mt-2">
                    {currentAppt.payment_receipt_url.toLowerCase().endsWith(".pdf") ||
                    currentAppt.payment_receipt_url.startsWith("data:application/pdf") ? (
                      <button
                        type="button"
                        onClick={() => onOpenReceipt?.(currentAppt)}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#d4af37]/40 bg-[#eae8e1] px-3 py-2 text-xs font-medium text-[#9a7414] hover:bg-[#222229]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Ver comprobante PDF ({currentAppt.payment_receipt_name || "comprobante.pdf"})
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenReceipt?.(currentAppt)}
                        className="group block w-full overflow-hidden rounded-lg border border-[#d4af37]/35 bg-[#f6f5f2] text-left"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={currentAppt.payment_receipt_url}
                          alt="Comprobante de pago del cliente"
                          className="max-h-56 w-full object-contain transition group-hover:opacity-90"
                        />
                        <div className="flex items-center justify-between border-t border-stone-200 px-3 py-1.5 text-[11px] text-[#9a7414]">
                          <span className="truncate">
                            {currentAppt.payment_receipt_name || "Comprobante adjunto"}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 font-semibold">
                            <ExternalLink className="h-3 w-3" />
                            Ampliar comprobante
                          </span>
                        </div>
                      </button>
                    )}
                  </dd>
                </div>
              )}
            </dl>

            {/* Cancellation audit info */}
            {currentAppt.cancelled_at && (
              <div className="rounded-xl border border-purple-500/30 bg-purple-500/10 p-3.5 text-xs">
                <p className="font-semibold text-purple-800">Registro de cancelación / rechazo</p>
                <p className="mt-1 text-purple-900/90">
                  <strong>Motivo:</strong> {currentAppt.cancellation_reason || "No especificado"}
                </p>
                <p className="mt-1 text-purple-800/80">
                  <strong>Realizado por:</strong>{" "}
                  {currentAppt.cancelled_by_role === "client"
                    ? `${currentAppt.client_name} (Cliente)`
                    : `${currentAppt.cancelled_by_name || "Administrador"} (${currentAppt.cancelled_by_role})`}
                </p>
                <p className="tabular-nums mt-0.5 text-purple-800/75">
                  <strong>Fecha y hora:</strong>{" "}
                  {new Date(currentAppt.cancelled_at).toLocaleString("es-CO")}
                </p>
              </div>
            )}

            {/* WhatsApp Notification Panel when cancelled by barber */}
            {currentAppt.status === "cancelled_by_barber" && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
                    <MessageCircle className="h-4 w-4" />
                    Notificar al cliente por WhatsApp
                  </div>
                  {currentAppt.whatsapp_notified_at && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                      Notificado {new Date(currentAppt.whatsapp_notified_at).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  )}
                </div>

                <p className="mt-2 rounded-lg border border-stone-200 bg-[#f6f5f2] p-3 text-xs leading-relaxed text-[#18181b]/90">
                  {whatsappMessage}
                </p>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleOpenWhatsApp}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Abrir WhatsApp con mensaje
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-2.5 text-xs font-medium text-[#18181b] hover:bg-stone-200/60"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Copiado" : "Copiar"}
                  </button>
                </div>
              </div>
            )}

            {autoWaQueued && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/12 p-3 text-xs text-emerald-800">
                Mensaje automático puesto en cola por el WhatsApp del negocio.
              </div>
            )}

            {/* Actions Footer */}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-stone-200 pt-4">
              {currentAppt.status === "confirmed" && (
                <button
                  type="button"
                  onClick={handleOpenConfirmedWhatsApp}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/25"
                >
                  <MessageCircle className="h-4 w-4" />
                  Enviar confirmación por WhatsApp
                </button>
              )}

              {canReview && (
                <>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleConfirmPayment}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Confirmar pago y cita
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setStep("confirm_reject")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-500/20 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" />
                    Rechazar
                  </button>
                </>
              )}

              {canBarberCancel && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setReason("");
                    setError(null);
                    setStep("confirm_cancel");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-purple-400/50 bg-purple-600/25 px-4 py-2 text-xs font-semibold text-purple-800 transition hover:bg-purple-600/40 disabled:opacity-50"
                >
                  Cancelar cita
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-stone-300 px-4 py-2 text-xs font-medium text-[#18181b]/80 hover:bg-stone-200/60"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
