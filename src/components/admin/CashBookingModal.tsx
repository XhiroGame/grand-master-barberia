"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Banknote, CheckCircle2, X } from "lucide-react";
import type { Appointment, Service, TimeSlot, User } from "@/lib/types";
import {
  addDaysYMD,
  DAY_SHORT_ES,
  formatDateSpanish,
  formatDateYMD,
  formatTime12h,
  parseYMD,
} from "@/lib/datetime";
import { formatCurrencyCOP } from "@/lib/status";

interface CashBookingModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (appt: Appointment) => void;
  barberId: number;
  barbers: User[];
}

export default function CashBookingModal({
  open,
  onClose,
  onCreated,
  barberId,
}: CashBookingModalProps) {
  const [services, setServices] = useState<Service[]>([]);
  const [serviceId, setServiceId] = useState<number>(1);
  const [date, setDate] = useState<string>(() => formatDateYMD(new Date()));
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const quickDays = useMemo(() => {
    const today = formatDateYMD(new Date());
    return Array.from({ length: 7 }, (_, i) => addDaysYMD(today, i));
  }, []);

  const loadSlots = useCallback(
    async (sId: number, d: string) => {
      setLoadingSlots(true);
      setSelectedSlot(null);
      try {
        const qs = new URLSearchParams({
          barberId: String(barberId),
          serviceId: String(sId),
          date: d,
        });
        const res = await fetch(`/api/availability?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as { slots?: TimeSlot[] };
        setSlots((data.slots || []).filter((s) => s.available));
      } catch {
        setSlots([]);
      } finally {
        setLoadingSlots(false);
      }
    },
    [barberId]
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setClientName("");
    setClientPhone("");
    setSelectedSlot(null);
    const today = formatDateYMD(new Date());
    setDate(today);

    fetch("/api/availability", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { services?: Service[] }) => {
        const list = data.services || [];
        setServices(list);
        const firstId = list[0]?.id || 1;
        setServiceId(firstId);
        loadSlots(firstId, today);
      })
      .catch(() => {});
  }, [open, loadSlots]);

  if (!open) return null;

  const validPhone = /^3\d{9}$/.test(clientPhone);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSlot || !validPhone || clientName.trim().length < 2) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId,
          serviceId,
          clientName: clientName.trim(),
          clientPhone,
          startDatetime: selectedSlot.start_datetime,
          paymentMethod: "Efectivo en barbería",
          confirmImmediately: true,
        }),
      });
      const data = (await res.json()) as { appointment?: Appointment; error?: string };
      if (!res.ok || !data.appointment) {
        setError(data.error || "No se pudo registrar la cita.");
        loadSlots(serviceId, date);
      } else {
        onCreated(data.appointment);
        onClose();
      }
    } catch {
      setError("Error de conexión al registrar la cita.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm">
      <div className="my-6 w-full max-w-lg rounded-2xl border border-[#d4af37]/35 bg-white shadow-xs p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between border-b border-stone-200 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-700">
              <Banknote className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                Nueva cita pagada en persona
              </h2>
              <p className="text-xs text-[#64625a]">
                Separa y confirma al instante cuando el cliente te paga en efectivo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#64625a] hover:text-[#18181b]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Service */}
          <div className="grid grid-cols-2 gap-2">
            {services.map((s) => {
              const active = serviceId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setServiceId(s.id);
                    loadSlots(s.id, date);
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-[#d4af37] bg-[#d4af37]/15 text-[#18181b]"
                      : "border-stone-200 bg-[#f6f5f2] text-[#64625a]"
                  }`}
                >
                  <span className="block font-semibold text-[#18181b]">{s.name}</span>
                  <span className="tabular-nums text-[#9a7414]">
                    {formatCurrencyCOP(s.price)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Day */}
          <div>
            <div className="flex items-center justify-between">
              <label className="font-medium text-[#64625a]">Día ({formatDateSpanish(date)})</label>
              <input
                type="date"
                min={formatDateYMD(new Date())}
                value={date}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setDate(e.target.value);
                  loadSlots(serviceId, e.target.value);
                }}
                className="rounded border border-stone-300 bg-[#f6f5f2] px-2 py-1 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
            <div className="mt-2 grid grid-cols-7 gap-1.5">
              {quickDays.map((d, idx) => {
                const dt = parseYMD(d);
                const active = date === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setDate(d);
                      loadSlots(serviceId, d);
                    }}
                    className={`flex flex-col items-center rounded-lg border py-1.5 transition ${
                      active
                        ? "border-[#d4af37] bg-[#d4af37] font-bold text-[#0a0a0b]"
                        : "border-stone-200 bg-[#f6f5f2] text-[#18181b]"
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
          </div>

          {/* Time Slot */}
          <div>
            <label className="block font-medium text-[#64625a]">Hora disponible</label>
            {loadingSlots ? (
              <p className="mt-2 text-[#64625a]">Cargando horarios...</p>
            ) : slots.length === 0 ? (
              <p className="mt-2 rounded-lg border border-stone-200 bg-[#f6f5f2] p-3 text-[#64625a]">
                No hay cupos disponibles en esta fecha.
              </p>
            ) : (
              <div className="mt-2 grid max-h-40 grid-cols-3 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-4">
                {slots.map((slot) => {
                  const active = selectedSlot?.start_datetime === slot.start_datetime;
                  return (
                    <button
                      key={slot.start_datetime}
                      type="button"
                      onClick={() => setSelectedSlot(slot)}
                      className={`tabular-nums rounded-lg border py-2 font-medium transition ${
                        active
                          ? "border-[#d4af37] bg-[#d4af37] font-bold text-[#0a0a0b]"
                          : "border-stone-200 bg-[#f6f5f2] text-[#18181b]"
                      }`}
                    >
                      {formatTime12h(slot.start_time)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Client Name & Phone */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-[#18181b]">Nombre del cliente *</label>
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Ej. Carlos Gómez"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#18181b]">
                WhatsApp (10 dígitos) *
              </label>
              <input
                type="tel"
                inputMode="numeric"
                required
                maxLength={10}
                minLength={10}
                value={clientPhone}
                onChange={(e) =>
                  setClientPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                }
                placeholder="Ej. 3114567890"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-300 px-4 py-2 text-xs text-[#18181b]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                !selectedSlot ||
                clientName.trim().length < 2 ||
                !validPhone
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? "Guardando..." : "Confirmar cita pagada"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
