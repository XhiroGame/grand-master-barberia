"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  MessageCircle,
  Repeat,
  X,
} from "lucide-react";
import type {
  Appointment,
  BatchCancelledNotification,
  BlockConflictSummary,
  BlockScope,
  BlockType,
  RecurrencePattern,
  ScheduleBlock,
  User,
} from "@/lib/types";
import {
  addDaysYMD,
  DAY_SHORT_ES,
  formatDateTimeSpanish,
  formatDateYMD,
  formatTime12h,
  getWeekdayOfYMD,
  minutesToTime,
  parseYMD,
  timeToMinutes,
} from "@/lib/datetime";

const BASE_BLOCK_TIMES: string[] = [];
for (let mins = 6 * 60; mins <= 23 * 60 + 30; mins += 30) {
  BASE_BLOCK_TIMES.push(minutesToTime(mins));
}
BASE_BLOCK_TIMES.push("23:59");

function buildBlockTimeOptions(currentValue: string): string[] {
  if (!currentValue || BASE_BLOCK_TIMES.includes(currentValue)) {
    return BASE_BLOCK_TIMES;
  }
  return [...BASE_BLOCK_TIMES, currentValue].sort();
}

const QUICK_BLOCK_REASONS = [
  "Diligencia personal",
  "Cita médica",
  "Descanso",
  "Imprevisto",
] as const;

export interface RestOfDayContext {
  nowTime: string;
  configuredCloseTime: string;
  alreadyPastConfiguredClose: boolean;
  lastAppointmentEndTime: string | null;
  effectiveCloseTime: string;
  upcomingAppointments: Appointment[];
}

export interface BlockFormPreset {
  blockScope?: BlockScope;
  blockType?: BlockType;
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  recurrencePattern?: RecurrencePattern;
  recurrenceDays?: number[];
  reason?: string;
  restOfDayContext?: RestOfDayContext;
}

interface BlockFormModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  barbers: User[];
  defaultBarberId: number;
  editingBlock?: ScheduleBlock | null;
  defaultDate?: string;
  preset?: BlockFormPreset | null;
}

export default function BlockFormModal({
  open,
  onClose,
  onSaved,
  barbers,
  defaultBarberId,
  editingBlock,
  defaultDate,
  preset,
}: BlockFormModalProps) {
  const initialDate = defaultDate || formatDateYMD(new Date());

  const [barberId, setBarberId] = useState<number>(defaultBarberId);
  const [blockScope, setBlockScope] = useState<BlockScope>("time_range");
  const [blockType, setBlockType] = useState<BlockType>("one_time");
  const [startDate, setStartDate] = useState(initialDate);
  const [endDate, setEndDate] = useState(initialDate);
  const [startTime, setStartTime] = useState("14:00");
  const [endTime, setEndTime] = useState("16:00");
  const [recurrencePattern, setRecurrencePattern] =
    useState<RecurrencePattern>("weekly");
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([
    getWeekdayOfYMD(initialDate),
  ]);
  const [recurrenceUntil, setRecurrenceUntil] = useState("");
  const [reason, setReason] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<BlockConflictSummary | null>(null);
  const [batchCancelReason, setBatchCancelReason] = useState("");
  const [batchNotifications, setBatchNotifications] = useState<
    BatchCancelledNotification[] | null
  >(null);
  const [sentIds, setSentIds] = useState<number[]>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConflicts(null);
    setBatchNotifications(null);
    setSentIds([]);
    setCopiedId(null);

    if (editingBlock) {
      setBarberId(editingBlock.barber_id);
      setBlockScope(editingBlock.block_scope);
      setBlockType(editingBlock.block_type);
      setStartDate(editingBlock.start_datetime.slice(0, 10));
      setEndDate(editingBlock.end_datetime.slice(0, 10));
      setStartTime(
        editingBlock.block_scope === "full_day"
          ? "08:00"
          : editingBlock.start_datetime.slice(11, 16)
      );
      setEndTime(
        editingBlock.block_scope === "full_day"
          ? "18:00"
          : editingBlock.end_datetime.slice(11, 16)
      );
      setRecurrencePattern(editingBlock.recurrence_pattern || "weekly");
      setRecurrenceDays(
        editingBlock.recurrence_days && editingBlock.recurrence_days.length > 0
          ? editingBlock.recurrence_days
          : [getWeekdayOfYMD(editingBlock.start_datetime.slice(0, 10))]
      );
      setRecurrenceUntil(editingBlock.recurrence_until || "");
      setReason(editingBlock.reason || "");
      setBatchCancelReason(editingBlock.reason || "");
    } else {
      const d = preset?.startDate || defaultDate || formatDateYMD(new Date());
      setBarberId(defaultBarberId);
      setBlockScope(preset?.blockScope || "time_range");
      setBlockType(preset?.blockType || "one_time");
      setStartDate(d);
      setEndDate(preset?.endDate || d);
      setStartTime(preset?.startTime || "14:00");
      setEndTime(preset?.endTime || "16:00");
      setRecurrencePattern(preset?.recurrencePattern || "weekly");
      setRecurrenceDays(
        preset?.recurrenceDays && preset.recurrenceDays.length > 0
          ? preset.recurrenceDays
          : [getWeekdayOfYMD(d)]
      );
      setRecurrenceUntil("");
      setReason(preset?.reason || "");
      setBatchCancelReason(preset?.reason || "");
    }
  }, [open, editingBlock, defaultBarberId, defaultDate, preset]);

  if (!open) return null;

  function toggleWeekday(wd: number) {
    setRecurrenceDays((prev) =>
      prev.includes(wd) ? prev.filter((d) => d !== wd) : [...prev, wd].sort()
    );
  }

  async function submitBlock(forceWithWarning: boolean, cancelAffectedAppointments = false) {
    setSubmitting(true);
    setError(null);

    const effectiveEndDate =
      blockType === "recurring" ? startDate : blockScope === "full_day" ? endDate : startDate;

    const payload = {
      barberId,
      blockScope,
      blockType,
      startDatetime:
        blockScope === "full_day"
          ? `${startDate}T00:00`
          : `${startDate}T${startTime}`,
      endDatetime:
        blockScope === "full_day"
          ? `${effectiveEndDate}T23:59`
          : `${effectiveEndDate}T${endTime}`,
      recurrencePattern: blockType === "recurring" ? recurrencePattern : null,
      recurrenceDays:
        blockType === "recurring" && recurrencePattern === "weekly"
          ? recurrenceDays
          : null,
      recurrenceUntil:
        blockType === "recurring" && recurrenceUntil.trim()
          ? recurrenceUntil.trim()
          : null,
      reason: reason.trim() || null,
      forceWithWarning,
      cancelAffectedAppointments: !editingBlock && cancelAffectedAppointments,
      cancellationReason:
        batchCancelReason.trim() ||
        reason.trim() ||
        "Imprevisto en la agenda del barbero",
      bookingUrl: typeof window !== "undefined" ? `${window.location.origin}/` : "/",
    };

    try {
      const url = editingBlock ? `/api/blocks/${editingBlock.id}` : "/api/blocks";
      const method = editingBlock ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        saved?: boolean;
        requiresConfirmation?: boolean;
        conflicts?: BlockConflictSummary;
        batchNotifications?: BatchCancelledNotification[];
        error?: string;
      };

      if (res.status === 409 && data.requiresConfirmation && data.conflicts) {
        setConflicts(data.conflicts);
        if (!batchCancelReason.trim()) {
          setBatchCancelReason(reason.trim() || "Imprevisto en el horario del barbero");
        }
        return;
      }

      if (!res.ok || !data.saved) {
        setError(data.error || "No se pudo guardar el bloqueo");
        return;
      }

      onSaved();

      if (data.batchNotifications && data.batchNotifications.length > 0) {
        setConflicts(null);
        setBatchNotifications(data.batchNotifications);
        return;
      }

      onClose();
    } catch {
      setError("Error de conexión al guardar el bloqueo.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenBatchWhatsApp(item: BatchCancelledNotification) {
    window.open(item.whatsappUrl, "_blank", "noopener,noreferrer");
    setSentIds((prev) =>
      prev.includes(item.appointment.id) ? prev : [...prev, item.appointment.id]
    );
    try {
      await fetch(`/api/appointments/${item.appointment.id}/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingUrl: `${window.location.origin}/`,
          markSent: true,
        }),
      });
      onSaved();
    } catch {
      // ignore non-blocking telemetry error
    }
  }

  async function handleCopyBatchMessage(item: BatchCancelledNotification) {
    await navigator.clipboard.writeText(item.whatsappMessage);
    setCopiedId(item.appointment.id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitBlock(false, false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm">
      <div className="my-8 w-full max-w-xl rounded-2xl border border-[#d4af37]/35 bg-white shadow-xs p-6 shadow-2xl">
        <div className="flex items-start justify-between border-b border-stone-200 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-rose-400/40 bg-rose-500/15 text-rose-700">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                {editingBlock ? "Editar bloqueo de agenda" : "Nuevo bloqueo de disponibilidad"}
              </h2>
              <p className="text-xs text-[#64625a]">
                Los clientes no podrán agendar en las franjas bloqueadas.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#64625a] hover:bg-stone-200/60 hover:text-[#18181b]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Batch WhatsApp Notification List (after emergency batch-cancel) */}
        {batchNotifications ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                <div>
                  <h3 className="font-semibold text-emerald-800">
                    Bloqueo aplicado y {batchNotifications.length}{" "}
                    {batchNotifications.length === 1
                      ? "cita cancelada"
                      : "citas canceladas"}{" "}
                    en lote
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-emerald-100/85">
                    El historial quedó guardado. Usa los botones de WhatsApp para avisar a cada cliente con 1 toque (el mensaje ya viene redactado con el enlace para reagendar).
                  </p>
                </div>
              </div>
            </div>

            <ul className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
              {batchNotifications.map((item) => {
                const notified = sentIds.includes(item.appointment.id);
                const copied = copiedId === item.appointment.id;
                return (
                  <li
                    key={item.appointment.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-[#f1f0ec] p-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-[#18181b]">
                        {item.appointment.client_name}{" "}
                        <span className="font-normal text-[#64625a]">
                          ({item.appointment.booking_code})
                        </span>
                      </p>
                      <p className="tabular-nums text-[#64625a]">
                        {formatDateTimeSpanish(item.appointment.start_datetime)} ·{" "}
                        {item.appointment.client_phone}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCopyBatchMessage(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-[11px] text-[#18181b]/85 hover:bg-stone-200/60"
                      >
                        {copied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copiar
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenBatchWhatsApp(item)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                          notified
                            ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-700"
                            : "bg-emerald-600 text-white hover:bg-emerald-500"
                        }`}
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        {notified ? "Enviado ✓" : "Abrir WhatsApp"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="flex justify-end border-t border-stone-200 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[#d4af37] px-5 py-2 text-sm font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
              >
                Listo, cerrar
              </button>
            </div>
          </div>
        ) : conflicts ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-amber-500/50 bg-amber-500/12 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                <div>
                  <h3 className="font-semibold text-amber-800">
                    Advertencia: este bloqueo afecta {conflicts.totalAffected}{" "}
                    {conflicts.totalAffected === 1 ? "cita existente" : "citas existentes"}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-amber-900/85">
                    Puedes crear el bloqueo y cancelar automáticamente todas las citas afectadas en 1 solo paso (con lista de WhatsApp lista para enviar), o crear solo el bloqueo y gestionar cada cita después.
                  </p>
                </div>
              </div>
            </div>

            {conflicts.confirmedAppointments.length > 0 && (
              <div className="rounded-xl border border-emerald-500/35 bg-[#f1f0ec] p-3.5">
                <p className="text-xs font-semibold text-emerald-700">
                  Citas confirmadas afectadas ({conflicts.confirmedAppointments.length})
                </p>
                <ul className="mt-2 space-y-2">
                  {conflicts.confirmedAppointments.map((a) => (
                    <li
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-stone-200/60 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#18181b]">{a.client_name}</span>
                        <span className="ml-2 text-[#64625a]">({a.booking_code})</span>
                        <p className="text-[#64625a]">{a.service_name}</p>
                      </div>
                      <span className="tabular-nums font-medium text-emerald-700">
                        {formatDateTimeSpanish(a.start_datetime)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {conflicts.pendingPaymentAppointments.length > 0 && (
              <div className="rounded-xl border border-amber-500/35 bg-[#f1f0ec] p-3.5">
                <p className="text-xs font-semibold text-amber-700">
                  Solicitudes pendientes de pago / revisión ({conflicts.pendingPaymentAppointments.length})
                </p>
                <ul className="mt-2 space-y-2">
                  {conflicts.pendingPaymentAppointments.map((a) => (
                    <li
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-stone-200/60 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#18181b]">{a.client_name}</span>
                        <span className="ml-2 text-[#64625a]">({a.booking_code})</span>
                        <p className="text-[#64625a]">
                          {a.service_name} · Pago: {a.payment_method}
                        </p>
                      </div>
                      <span className="tabular-nums font-medium text-amber-700">
                        {formatDateTimeSpanish(a.start_datetime)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!editingBlock && (
              <div>
                <label className="block text-xs font-medium text-[#64625a]">
                  Motivo de cancelación (para el historial si cancelas en lote)
                </label>
                <input
                  type="text"
                  value={batchCancelReason}
                  onChange={(e) => setBatchCancelReason(e.target.value)}
                  placeholder="Ej. Imprevisto de fuerza mayor"
                  className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                />
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-stone-200 pt-4">
              <button
                type="button"
                onClick={() => setConflicts(null)}
                className="rounded-lg border border-stone-300 px-3.5 py-2 text-xs text-[#18181b]/85 hover:bg-stone-200/60"
              >
                Volver y ajustar
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitBlock(true, false)}
                className="rounded-lg border border-amber-500/50 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-500/25 disabled:opacity-50"
              >
                {submitting ? "Guardando..." : "Solo crear bloqueo"}
              </button>
              {!editingBlock && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => submitBlock(true, true)}
                  className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:opacity-50"
                >
                  {submitting
                    ? "Procesando..."
                    : "Bloquear y cancelar citas afectadas"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleFormSubmit} className="mt-5 space-y-4">
            {error && (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700">
                {error}
              </div>
            )}

            {/* Smart Rest-of-Day Context Banner */}
            {!editingBlock && preset?.restOfDayContext && (
              <div className="rounded-xl border border-[#d4af37]/35 bg-[#d4af37]/8 p-3.5 text-xs">
                {preset.restOfDayContext.upcomingAppointments.length > 0 ? (
                  <div className="space-y-2.5">
                    <p className="font-semibold text-[#9a7414]">
                      Tienes {preset.restOfDayContext.upcomingAppointments.length}{" "}
                      {preset.restOfDayContext.upcomingAppointments.length === 1
                        ? "cita activa por delante hoy"
                        : "citas activas por delante hoy"}{" "}
                      (última termina a las{" "}
                      {formatTime12h(
                        preset.restOfDayContext.lastAppointmentEndTime ||
                          preset.restOfDayContext.nowTime
                      )}
                      ):
                    </p>
                    <ul className="space-y-1 text-[11px] text-[#18181b]/85">
                      {preset.restOfDayContext.upcomingAppointments.map((a) => (
                        <li
                          key={a.id}
                          className="flex items-center justify-between rounded bg-[#f6f5f2]/70 px-2.5 py-1"
                        >
                          <span className="font-medium">{a.client_name}</span>
                          <span className="tabular-nums text-[#9a7414]">
                            {formatTime12h(a.start_datetime.slice(11, 16))} –{" "}
                            {formatTime12h(a.end_datetime.slice(11, 16))}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {preset.restOfDayContext.lastAppointmentEndTime && (
                        <button
                          type="button"
                          onClick={() => {
                            const ctx = preset.restOfDayContext!;
                            setBlockScope("time_range");
                            setBlockType("one_time");
                            setStartTime(ctx.lastAppointmentEndTime!);
                            setEndTime(
                              ctx.configuredCloseTime > ctx.lastAppointmentEndTime!
                                ? ctx.configuredCloseTime
                                : "23:59"
                            );
                          }}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                            startTime === preset.restOfDayContext.lastAppointmentEndTime
                              ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                              : "border-[#d4af37]/40 bg-[#f6f5f2] text-[#9a7414] hover:bg-[#d4af37]/15"
                          }`}
                        >
                          Atenderlos y bloquear desde{" "}
                          {formatTime12h(preset.restOfDayContext.lastAppointmentEndTime)}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const ctx = preset.restOfDayContext!;
                          setBlockScope("time_range");
                          setBlockType("one_time");
                          setStartTime(ctx.nowTime);
                          setEndTime(ctx.effectiveCloseTime);
                        }}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                          startTime === preset.restOfDayContext.nowTime
                            ? "border-rose-400 bg-rose-500 text-white"
                            : "border-rose-500/40 bg-rose-500/10 text-rose-800 hover:bg-rose-500/20"
                        }`}
                      >
                        Bloquear ya mismo desde {formatTime12h(preset.restOfDayContext.nowTime)} (cancelar citas)
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1 text-[#18181b]/90">
                    <p className="font-semibold text-[#9a7414]">
                      No tienes clientes agendados por delante hoy.
                    </p>
                    <p className="text-[11px] text-[#64625a]">
                      Bloqueando a partir de ahora ({formatTime12h(preset.restOfDayContext.nowTime)}) hasta las{" "}
                      {formatTime12h(preset.restOfDayContext.effectiveCloseTime)}.
                      {preset.restOfDayContext.alreadyPastConfiguredClose &&
                        ` Nota: tu cierre laboral habitual ya pasó (${formatTime12h(preset.restOfDayContext.configuredCloseTime)}).`}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Barber selector (only shown if multiple barbers exist) */}
            {barbers.length > 1 && (
              <div>
                <label className="block text-xs font-medium text-[#64625a]">Barbero</label>
                <select
                  value={barberId}
                  onChange={(e) => setBarberId(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2.5 text-sm outline-none focus:border-[#d4af37]"
                >
                  {barbers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 1-Tap Fast Presets inside Modal */}
            {!editingBlock && (
              <div className="rounded-xl border border-[#d4af37]/25 bg-[#f1f0ec] p-3">
                <span className="block text-[11px] font-semibold text-[#9a7414]">
                  Atajos rápidos en 1 toque:
                </span>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    {
                      label: "1 hora ahora",
                      apply: () => {
                        const now = new Date();
                        const today = formatDateYMD(now);
                        const startM = Math.min(
                          22 * 60 + 30,
                          Math.max(8 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30)
                        );
                        const endM = Math.min(23 * 60 + 30, startM + 60);
                        setBlockScope("time_range");
                        setBlockType("one_time");
                        setStartDate(today);
                        setEndDate(today);
                        setStartTime(minutesToTime(startM));
                        setEndTime(minutesToTime(endM));
                      },
                    },
                    {
                      label: "2 horas ahora",
                      apply: () => {
                        const now = new Date();
                        const today = formatDateYMD(now);
                        const startM = Math.min(
                          21 * 60 + 30,
                          Math.max(8 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30)
                        );
                        const endM = Math.min(23 * 60 + 30, startM + 120);
                        setBlockScope("time_range");
                        setBlockType("one_time");
                        setStartDate(today);
                        setEndDate(today);
                        setStartTime(minutesToTime(startM));
                        setEndTime(minutesToTime(endM));
                      },
                    },
                    {
                      label: "Tarde hoy (2–6 p. m.)",
                      apply: () => {
                        const today = formatDateYMD(new Date());
                        setBlockScope("time_range");
                        setBlockType("one_time");
                        setStartDate(today);
                        setEndDate(today);
                        setStartTime("14:00");
                        setEndTime("18:00");
                      },
                    },
                    {
                      label: "Hoy completo",
                      apply: () => {
                        const today = formatDateYMD(new Date());
                        setBlockScope("full_day");
                        setBlockType("one_time");
                        setStartDate(today);
                        setEndDate(today);
                      },
                    },
                    {
                      label: "Mañana completo",
                      apply: () => {
                        const tomorrow = addDaysYMD(formatDateYMD(new Date()), 1);
                        setBlockScope("full_day");
                        setBlockType("one_time");
                        setStartDate(tomorrow);
                        setEndDate(tomorrow);
                      },
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.apply}
                      className="rounded-full border border-stone-300 bg-[#eae8e1] px-2.5 py-1 text-[11px] font-medium text-[#18181b] transition hover:border-[#d4af37]/60 hover:text-[#9a7414]"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Scope & Type Toggles */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-[#64625a]">
                  Alcance
                </label>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-[#f6f5f2] p-1">
                  <button
                    type="button"
                    onClick={() => setBlockScope("time_range")}
                    className={`flex items-center justify-center gap-1 rounded-md py-2 text-xs font-medium transition ${
                      blockScope === "time_range"
                        ? "bg-[#d4af37] text-[#0a0a0b]"
                        : "text-[#64625a] hover:text-[#18181b]"
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Horas
                  </button>
                  <button
                    type="button"
                    onClick={() => setBlockScope("full_day")}
                    className={`flex items-center justify-center gap-1 rounded-md py-2 text-xs font-medium transition ${
                      blockScope === "full_day"
                        ? "bg-[#d4af37] text-[#0a0a0b]"
                        : "text-[#64625a] hover:text-[#18181b]"
                    }`}
                  >
                    <Calendar className="h-3.5 w-3.5" />
                    Día
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#64625a]">
                  Frecuencia
                </label>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-[#f6f5f2] p-1">
                  <button
                    type="button"
                    onClick={() => setBlockType("one_time")}
                    className={`rounded-md py-2 text-xs font-medium transition ${
                      blockType === "one_time"
                        ? "bg-[#d4af37] text-[#0a0a0b]"
                        : "text-[#64625a] hover:text-[#18181b]"
                    }`}
                  >
                    Único
                  </button>
                  <button
                    type="button"
                    onClick={() => setBlockType("recurring")}
                    className={`flex items-center justify-center gap-1 rounded-md py-2 text-xs font-medium transition ${
                      blockType === "recurring"
                        ? "bg-[#d4af37] text-[#0a0a0b]"
                        : "text-[#64625a] hover:text-[#18181b]"
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    Repetir
                  </button>
                </div>
              </div>
            </div>

            {/* Easy Day Strip + Optional Calendar Picker */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-[#64625a]">
                  {blockType === "recurring" ? "Desde el día" : "Día a bloquear"}
                </label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setStartDate(e.target.value);
                    if (endDate < e.target.value) setEndDate(e.target.value);
                  }}
                  className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
                />
              </div>

              <div className="mt-2 grid grid-cols-7 gap-1.5">
                {Array.from({ length: 7 }, (_, idx) =>
                  addDaysYMD(formatDateYMD(new Date()), idx)
                ).map((ymd, idx) => {
                  const dt = parseYMD(ymd);
                  const active = startDate === ymd;
                  return (
                    <button
                      key={ymd}
                      type="button"
                      onClick={() => {
                        setStartDate(ymd);
                        setEndDate(ymd);
                      }}
                      className={`flex flex-col items-center rounded-lg border py-1.5 text-xs transition ${
                        active
                          ? "border-[#d4af37] bg-[#d4af37] font-bold text-[#0a0a0b]"
                          : "border-stone-200 bg-[#f6f5f2] text-[#18181b] hover:border-[#d4af37]/45"
                      }`}
                    >
                      <span className="text-[10px] opacity-80">
                        {idx === 0 ? "Hoy" : DAY_SHORT_ES[dt.getDay()]}
                      </span>
                      <span className="tabular-nums font-semibold">{dt.getDate()}</span>
                    </button>
                  );
                })}
              </div>

              {blockType === "one_time" && blockScope === "full_day" && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-[#f1f0ec] px-3 py-2 text-xs">
                  <span className="text-[#64625a]">Hasta el día (si son varios días):</span>
                  <input
                    type="date"
                    required
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="rounded border border-stone-300 bg-[#f6f5f2] px-2 py-1 text-xs outline-none focus:border-[#d4af37]"
                  />
                </div>
              )}

              {blockType === "recurring" && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-[#f1f0ec] px-3 py-2 text-xs">
                  <span className="text-[#64625a]">Repetir hasta (opcional):</span>
                  <input
                    type="date"
                    min={startDate}
                    value={recurrenceUntil}
                    onChange={(e) => setRecurrenceUntil(e.target.value)}
                    className="rounded border border-stone-300 bg-[#f6f5f2] px-2 py-1 text-xs outline-none focus:border-[#d4af37]"
                  />
                </div>
              )}
            </div>

            {/* Clean 12h Time Dropdowns + Duration Chips */}
            {blockScope === "time_range" && (
              <div className="rounded-xl border border-stone-200 bg-[#f1f0ec] p-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#64625a]">
                      Desde las
                    </label>
                    <select
                      value={startTime}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        setStartTime(nextStart);
                        if (endTime <= nextStart) {
                          const bumped = Math.min(
                            23 * 60 + 59,
                            timeToMinutes(nextStart) + 60
                          );
                          setEndTime(minutesToTime(bumped));
                        }
                      }}
                      className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2.5 text-xs font-medium text-[#18181b] outline-none focus:border-[#d4af37]"
                    >
                      {buildBlockTimeOptions(startTime)
                        .filter((t) => t < "23:59")
                        .map((t) => (
                          <option key={t} value={t}>
                            {formatTime12h(t)}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#64625a]">
                      Hasta las
                    </label>
                    <select
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2.5 text-xs font-medium text-[#18181b] outline-none focus:border-[#d4af37]"
                    >
                      {buildBlockTimeOptions(endTime)
                        .filter((t) => t > startTime)
                        .map((t) => (
                          <option key={t} value={t}>
                            {formatTime12h(t)}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                {/* Quick duration pills */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#64625a]">Duración rápida:</span>
                  {[
                    { label: "+30 min", mins: 30 },
                    { label: "+1 hora", mins: 60 },
                    { label: "+2 horas", mins: 120 },
                  ].map((d) => {
                    const targetEnd = minutesToTime(
                      Math.min(23 * 60 + 59, timeToMinutes(startTime) + d.mins)
                    );
                    const active = endTime === targetEnd;
                    return (
                      <button
                        key={d.label}
                        type="button"
                        onClick={() => setEndTime(targetEnd)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                          active
                            ? "border-[#d4af37] bg-[#d4af37] font-semibold text-[#0a0a0b]"
                            : "border-stone-300 bg-[#f6f5f2] text-[#18181b]/85 hover:border-[#d4af37]/50"
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                  {startTime < "18:00" && (
                    <button
                      type="button"
                      onClick={() => setEndTime("18:00")}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                        endTime === "18:00"
                          ? "border-[#d4af37] bg-[#d4af37] font-semibold text-[#0a0a0b]"
                          : "border-stone-300 bg-[#f6f5f2] text-[#18181b]/85 hover:border-[#d4af37]/50"
                      }`}
                    >
                      Hasta 6:00 p. m.
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Recurrence Rules */}
            {blockType === "recurring" && (
              <div className="space-y-3 rounded-xl border border-[#d4af37]/25 bg-[#f1f0ec] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#9a7414]">
                    Patrón de repetición
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRecurrencePattern("weekly")}
                      className={`rounded px-2.5 py-1 text-xs font-medium ${
                        recurrencePattern === "weekly"
                          ? "bg-[#d4af37] text-[#0a0a0b]"
                          : "bg-stone-200/60 text-[#64625a]"
                      }`}
                    >
                      Semanal
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecurrencePattern("daily")}
                      className={`rounded px-2.5 py-1 text-xs font-medium ${
                        recurrencePattern === "daily"
                          ? "bg-[#d4af37] text-[#0a0a0b]"
                          : "bg-stone-200/60 text-[#64625a]"
                      }`}
                    >
                      Diario
                    </button>
                  </div>
                </div>

                {recurrencePattern === "weekly" && (
                  <div>
                    <p className="mb-2 text-xs text-[#64625a]">
                      Días de la semana bloqueados:
                    </p>
                    <div className="grid grid-cols-7 gap-1.5">
                      {DAY_SHORT_ES.map((label, idx) => {
                        const selected = recurrenceDays.includes(idx);
                        return (
                          <button
                            key={label}
                            type="button"
                            onClick={() => toggleWeekday(idx)}
                            className={`rounded-lg border py-1.5 text-xs font-medium transition ${
                              selected
                                ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                                : "border-stone-200 bg-[#f6f5f2] text-[#64625a] hover:border-[#d4af37]/40"
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Optional Reason with 1-Tap Quick Pills */}
            <div>
              <label className="block text-xs font-medium text-[#64625a]">
                Motivo del bloqueo (opcional)
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {QUICK_BLOCK_REASONS.map((presetReason) => (
                  <button
                    key={presetReason}
                    type="button"
                    onClick={() => setReason(presetReason)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                      reason === presetReason
                        ? "border-[#d4af37] bg-[#d4af37]/20 text-[#9a7414]"
                        : "border-stone-200 bg-[#f6f5f2] text-[#64625a] hover:border-[#d4af37]/40"
                    }`}
                  >
                    {presetReason}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="O escribe otro motivo..."
                className="mt-2 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm text-[#18181b]/80 hover:bg-stone-200/60"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#d4af37] px-5 py-2 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868] disabled:opacity-50"
              >
                {submitting
                  ? "Validando..."
                  : editingBlock
                    ? "Guardar cambios"
                    : "Guardar bloqueo"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
