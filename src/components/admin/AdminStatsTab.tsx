"use client";

import React, { useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  MessageCircle,
  Scissors,
  Search,
  Send,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import type { Appointment } from "@/lib/types";
import {
  addDaysYMD,
  buildWhatsAppUrl,
  formatDateShortSpanish,
  formatDateYMD,
  getWeekStartMonday,
  parseYMD,
} from "@/lib/datetime";
import { formatCurrencyCOP } from "@/lib/status";

interface AdminStatsTabProps {
  appointments: Appointment[];
  barberId: number;
  onSelectAppointment: (appt: Appointment) => void;
  onToast: (msg: string) => void;
}

interface ClientSummary {
  phone: string;
  name: string;
  confirmedCount: number;
  totalSpent: number;
  lastCutDate: string; // YYYY-MM-DD
  lastCutDatetime: string; // YYYY-MM-DDTHH:mm
  lastServiceName: string;
  daysSinceLastCut: number; // positive = in the past, <=0 = today or upcoming
  hasUpcomingConfirmed: boolean;
}

type RetentionFilter = "all" | "15" | "30" | "60";

function formatElapsedTimeLabel(days: number): string {
  if (days < 0) return `Cita próxima en ${Math.abs(days)} d`;
  if (days === 0) return "Hoy";
  if (days === 1) return "Hace 1 día";
  if (days < 30) return `Hace ${days} días`;
  const months = Math.floor(days / 30);
  const remDays = days % 30;
  if (months === 1) {
    return remDays >= 5 ? `Hace 1 mes y ${remDays} días` : "Hace 1 mes";
  }
  return `Hace ${months} meses`;
}

export function buildHaircutFollowUpMessage(
  clientName: string,
  daysSinceLastCut: number,
  lastServiceName: string,
  bookingUrl: string
): string {
  const timeText =
    daysSinceLastCut >= 60
      ? `hace cerca de ${Math.floor(daysSinceLastCut / 30)} meses`
      : daysSinceLastCut >= 30
        ? "hace más de un mes"
        : daysSinceLastCut >= 14
          ? `hace ${daysSinceLastCut} días`
          : "hace unos días";

  return [
    `Hola, ${clientName}. Te saluda Jhonatan Mier de GrandMaster Barbería.`,
    `Vimos que tu último servicio (${lastServiceName}) fue ${timeText} y queremos invitarte a renovar tu corte esta semana.`,
    ``,
    `Puedes elegir tu horario en segundos desde aquí: ${bookingUrl}`,
  ].join("\n");
}

export default function AdminStatsTab({
  appointments,
  onToast,
}: AdminStatsTabProps) {
  const [retentionFilter, setRetentionFilter] = useState<RetentionFilter>("all");
  const [clientSearch, setClientSearch] = useState("");
  const [sendingPhone, setSendingPhone] = useState<string | null>(null);
  const [notifiedPhones, setNotifiedPhones] = useState<string[]>([]);

  const todayYMD = useMemo(() => formatDateYMD(new Date()), []);
  const weekMonday = useMemo(() => getWeekStartMonday(todayYMD), [todayYMD]);
  const weekSunday = useMemo(() => addDaysYMD(weekMonday, 6), [weekMonday]);
  const currentMonthPrefix = todayYMD.slice(0, 7); // YYYY-MM

  const stats = useMemo(() => {
    const confirmed = appointments.filter((a) => a.status === "confirmed");
    const pending = appointments.filter((a) => a.status === "pending_review");
    const cancelled = appointments.filter(
      (a) =>
        a.status === "cancelled_by_barber" ||
        a.status === "cancelled_by_client" ||
        a.status === "rejected"
    );

    let todayRevenue = 0;
    let todayCuts = 0;
    let weekRevenue = 0;
    let weekCuts = 0;
    let monthRevenue = 0;
    let monthCuts = 0;
    let totalRevenue = 0;

    const byService = new Map<
      string,
      { name: string; count: number; revenue: number }
    >();
    const byPayment = new Map<
      string,
      { method: string; count: number; revenue: number }
    >();

    for (const a of confirmed) {
      const d = a.start_datetime.slice(0, 10);
      const amt = a.payment_amount || 0;
      totalRevenue += amt;

      if (d === todayYMD) {
        todayRevenue += amt;
        todayCuts += 1;
      }
      if (d >= weekMonday && d <= weekSunday) {
        weekRevenue += amt;
        weekCuts += 1;
      }
      if (d.startsWith(currentMonthPrefix)) {
        monthRevenue += amt;
        monthCuts += 1;
      }

      const sName = a.service_name || "Corte";
      const sEntry = byService.get(sName) || {
        name: sName,
        count: 0,
        revenue: 0,
      };
      sEntry.count += 1;
      sEntry.revenue += amt;
      byService.set(sName, sEntry);

      const pName = a.payment_method || "Efectivo en barbería";
      const pEntry = byPayment.get(pName) || {
        method: pName,
        count: 0,
        revenue: 0,
      };
      pEntry.count += 1;
      pEntry.revenue += amt;
      byPayment.set(pName, pEntry);
    }

    return {
      confirmedCount: confirmed.length,
      pendingCount: pending.length,
      cancelledCount: cancelled.length,
      todayRevenue,
      todayCuts,
      weekRevenue,
      weekCuts,
      monthRevenue,
      monthCuts,
      totalRevenue,
      servicesList: Array.from(byService.values()).sort(
        (a, b) => b.revenue - a.revenue
      ),
      paymentsList: Array.from(byPayment.values()).sort(
        (a, b) => b.revenue - a.revenue
      ),
    };
  }, [appointments, todayYMD, weekMonday, weekSunday, currentMonthPrefix]);

  const clients = useMemo(() => {
    const map = new Map<string, ClientSummary>();
    const todayMs = parseYMD(todayYMD).getTime();

    // Sort appointments oldest to newest so latest overwrites lastCut
    const sorted = [...appointments].sort((a, b) =>
      a.start_datetime.localeCompare(b.start_datetime)
    );

    for (const a of sorted) {
      if (a.status !== "confirmed" && a.status !== "pending_review") continue;
      const cleanPhone = a.client_phone.replace(/\D/g, "").slice(-10);
      if (!cleanPhone) continue;

      const apptDate = a.start_datetime.slice(0, 10);
      const apptMs = parseYMD(apptDate).getTime();
      const diffDays = Math.round((todayMs - apptMs) / (1000 * 60 * 60 * 24));

      const existing = map.get(cleanPhone);
      const isConfirmed = a.status === "confirmed";

      if (!existing) {
        map.set(cleanPhone, {
          phone: cleanPhone,
          name: a.client_name,
          confirmedCount: isConfirmed ? 1 : 0,
          totalSpent: isConfirmed ? a.payment_amount : 0,
          lastCutDate: apptDate,
          lastCutDatetime: a.start_datetime,
          lastServiceName: a.service_name || "Corte",
          daysSinceLastCut: diffDays,
          hasUpcomingConfirmed: isConfirmed && diffDays < 0,
        });
      } else {
        existing.name = a.client_name;
        if (isConfirmed) {
          existing.confirmedCount += 1;
          existing.totalSpent += a.payment_amount;
        }
        if (apptDate >= existing.lastCutDate) {
          existing.lastCutDate = apptDate;
          existing.lastCutDatetime = a.start_datetime;
          existing.lastServiceName = a.service_name || "Corte";
          existing.daysSinceLastCut = diffDays;
        }
        if (isConfirmed && diffDays < 0) {
          existing.hasUpcomingConfirmed = true;
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.daysSinceLastCut - a.daysSinceLastCut
    );
  }, [appointments, todayYMD]);

  const filteredClients = useMemo(() => {
    return clients.filter((c) => {
      if (retentionFilter === "15" && c.daysSinceLastCut < 15) return false;
      if (retentionFilter === "30" && c.daysSinceLastCut < 30) return false;
      if (retentionFilter === "60" && c.daysSinceLastCut < 60) return false;

      if (clientSearch.trim()) {
        const q = clientSearch.trim().toLowerCase();
        const hit =
          c.name.toLowerCase().includes(q) || c.phone.includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [clients, retentionFilter, clientSearch]);

  const due15Count = clients.filter((c) => c.daysSinceLastCut >= 15).length;
  const due30Count = clients.filter((c) => c.daysSinceLastCut >= 30).length;
  const due60Count = clients.filter((c) => c.daysSinceLastCut >= 60).length;

  function handleOpenWhatsAppFollowUp(client: ClientSummary) {
    const origin =
      typeof window !== "undefined" ? `${window.location.origin}/` : "http://localhost:3000/";
    const msg = buildHaircutFollowUpMessage(
      client.name,
      client.daysSinceLastCut,
      client.lastServiceName,
      origin
    );
    const url = buildWhatsAppUrl(client.phone, msg);
    window.open(url, "_blank", "noopener,noreferrer");
    setNotifiedPhones((prev) =>
      prev.includes(client.phone) ? prev : [...prev, client.phone]
    );
    onToast(`Recordatorio abierto en WhatsApp para ${client.name}.`);
  }

  async function handleAutoBotSendFollowUp(client: ClientSummary) {
    setSendingPhone(client.phone);
    try {
      const origin =
        typeof window !== "undefined" ? `${window.location.origin}/` : "http://localhost:3000/";
      const msg = buildHaircutFollowUpMessage(
        client.name,
        client.daysSinceLastCut,
        client.lastServiceName,
        origin
      );
      const res = await fetch("/api/whatsapp/send-reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: client.phone,
          message: msg,
        }),
      });
      if (res.ok) {
        setNotifiedPhones((prev) =>
          prev.includes(client.phone) ? prev : [...prev, client.phone]
        );
        onToast(`Recordatorio enviado automáticamente a ${client.name}.`);
      } else {
        // Fallback smoothly to opening wa.me in 1 tap if bot is not connected
        handleOpenWhatsAppFollowUp(client);
      }
    } catch {
      handleOpenWhatsAppFollowUp(client);
    } finally {
      setSendingPhone(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Revenue & Performance KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#d4af37]/30 bg-white shadow-xs p-4">
          <div className="flex items-center justify-between text-xs text-[#64625a]">
            <span>Ingresos hoy</span>
            <DollarSign className="h-4 w-4 text-[#d4af37]" />
          </div>
          <p className="tabular-nums mt-1.5 text-xl font-bold text-[#9a7414] sm:text-2xl">
            {formatCurrencyCOP(stats.todayRevenue)}
          </p>
          <p className="mt-1 text-[11px] text-[#64625a]">
            {stats.todayCuts} {stats.todayCuts === 1 ? "corte hoy" : "cortes hoy"}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-white shadow-xs p-4">
          <div className="flex items-center justify-between text-xs text-[#64625a]">
            <span>Esta semana</span>
            <TrendingUp className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="tabular-nums mt-1.5 text-xl font-bold text-emerald-700 sm:text-2xl">
            {formatCurrencyCOP(stats.weekRevenue)}
          </p>
          <p className="mt-1 text-[11px] text-[#64625a]">
            {stats.weekCuts} {stats.weekCuts === 1 ? "corte confirmado" : "cortes confirmados"}
          </p>
        </div>

        <div className="rounded-xl border border-sky-500/25 bg-white shadow-xs p-4">
          <div className="flex items-center justify-between text-xs text-[#64625a]">
            <span>Este mes</span>
            <Calendar className="h-4 w-4 text-sky-400" />
          </div>
          <p className="tabular-nums mt-1.5 text-xl font-bold text-sky-300 sm:text-2xl">
            {formatCurrencyCOP(stats.monthRevenue)}
          </p>
          <p className="mt-1 text-[11px] text-[#64625a]">
            {stats.monthCuts} {stats.monthCuts === 1 ? "corte este mes" : "cortes este mes"}
          </p>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white shadow-xs p-4">
          <div className="flex items-center justify-between text-xs text-[#64625a]">
            <span>Total acumulado</span>
            <BarChart3 className="h-4 w-4 text-[#9a7414]" />
          </div>
          <p className="tabular-nums mt-1.5 text-xl font-bold text-[#18181b] sm:text-2xl">
            {formatCurrencyCOP(stats.totalRevenue)}
          </p>
          <p className="mt-1 text-[11px] text-[#64625a]">
            {stats.confirmedCount} confirmadas · {clients.length} clientes
          </p>
        </div>
      </div>

      {/* Service & Payment Breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5">
          <div className="flex items-center gap-2 border-b border-stone-200 pb-3">
            <Scissors className="h-4 w-4 text-[#d4af37]" />
            <h3 className="font-display text-xl font-semibold text-[#18181b]">
              Cortes más pedidos
            </h3>
          </div>
          {stats.servicesList.length === 0 ? (
            <p className="mt-4 text-xs text-[#64625a]">
              Aún no hay citas confirmadas para calcular estadísticas por servicio.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {stats.servicesList.map((s) => {
                const pct =
                  stats.totalRevenue > 0
                    ? Math.round((s.revenue / stats.totalRevenue) * 100)
                    : 0;
                return (
                  <div key={s.name} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#18181b]">
                        {s.name}{" "}
                        <span className="font-normal text-[#64625a]">
                          ({s.count} {s.count === 1 ? "cita" : "citas"})
                        </span>
                      </span>
                      <span className="tabular-nums font-semibold text-[#9a7414]">
                        {formatCurrencyCOP(s.revenue)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#f6f5f2]">
                      <div
                        className="h-full rounded-full bg-[#d4af37]"
                        style={{ width: `${Math.max(8, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5">
          <div className="flex items-center gap-2 border-b border-stone-200 pb-3">
            <DollarSign className="h-4 w-4 text-[#d4af37]" />
            <h3 className="font-display text-xl font-semibold text-[#18181b]">
              Ingresos por método de pago
            </h3>
          </div>
          {stats.paymentsList.length === 0 ? (
            <p className="mt-4 text-xs text-[#64625a]">
              Aún no hay pagos confirmados registrados.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {stats.paymentsList.map((p) => {
                const pct =
                  stats.totalRevenue > 0
                    ? Math.round((p.revenue / stats.totalRevenue) * 100)
                    : 0;
                return (
                  <div key={p.method} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#18181b]">
                        {p.method}{" "}
                        <span className="font-normal text-[#64625a]">
                          ({p.count} {p.count === 1 ? "pago" : "pagos"})
                        </span>
                      </span>
                      <span className="tabular-nums font-semibold text-emerald-700">
                        {formatCurrencyCOP(p.revenue)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#f6f5f2]">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${Math.max(8, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Client Re-engagement & Haircut Reminder CRM */}
      <section className="rounded-xl border border-[#d4af37]/25 bg-white shadow-xs p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#d4af37]/40 bg-[#d4af37]/10 text-[#9a7414]">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                Clientes y recordatorio para nuevo corte
              </h2>
              <p className="text-xs text-[#64625a]">
                Detecta quién lleva semanas o meses sin cortarse el cabello y envíale una invitación por WhatsApp en 1 toque.
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#64625a]" />
            <input
              type="text"
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Buscar cliente o celular..."
              className="w-full rounded-lg border border-stone-300 bg-[#f6f5f2] py-2 pr-3 pl-9 text-xs outline-none focus:border-[#d4af37]"
            />
          </div>
        </div>

        {/* Touch Filter Pills */}
        <div className="mt-4 flex flex-wrap gap-2">
          {(
            [
              {
                id: "all",
                label: `Todos los clientes (${clients.length})`,
              },
              {
                id: "15",
                label: `+15 días sin corte (${due15Count})`,
              },
              {
                id: "30",
                label: `+1 mes sin corte (${due30Count})`,
              },
              {
                id: "60",
                label: `+2 meses sin corte (${due60Count})`,
              },
            ] as const
          ).map((pill) => {
            const active = retentionFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setRetentionFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                    : "border-stone-300 bg-[#f1f0ec] text-[#18181b]/85 hover:border-[#d4af37]/45"
                }`}
              >
                {pill.id !== "all" && <Sparkles className="h-3.5 w-3.5" />}
                {pill.label}
              </button>
            );
          })}
        </div>

        {/* Client Cards Grid (Mobile & Desktop friendly) */}
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredClients.map((client) => {
            const isOverdue60 = client.daysSinceLastCut >= 60;
            const isOverdue30 = client.daysSinceLastCut >= 30;
            const isOverdue15 = client.daysSinceLastCut >= 15;
            const notified = notifiedPhones.includes(client.phone);

            const badgeClass = isOverdue60
              ? "border-rose-500/45 bg-rose-500/15 text-rose-800"
              : isOverdue30
                ? "border-amber-500/45 bg-amber-500/15 text-amber-800"
                : isOverdue15
                  ? "border-[#d4af37]/45 bg-[#d4af37]/15 text-[#9a7414]"
                  : "border-emerald-500/40 bg-emerald-500/12 text-emerald-700";

            return (
              <div
                key={client.phone}
                className="flex flex-col justify-between rounded-xl border border-stone-200 bg-[#f1f0ec] p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-[#18181b]">
                        {client.name}
                      </h3>
                      <p className="tabular-nums text-xs text-[#64625a]">
                        WhatsApp: {client.phone}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${badgeClass}`}
                    >
                      <Clock className="h-3 w-3" />
                      {formatElapsedTimeLabel(client.daysSinceLastCut)}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-stone-200/80 bg-white shadow-xs p-2.5 text-xs">
                    <div>
                      <span className="block text-[10px] text-[#64625a]">Último corte</span>
                      <span className="font-medium text-[#18181b]">
                        {formatDateShortSpanish(client.lastCutDate)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#64625a]">Servicio</span>
                      <span className="truncate font-medium text-[#9a7414]">
                        {client.lastServiceName}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#64625a]">Visitas / Total</span>
                      <span className="tabular-nums font-medium text-emerald-700">
                        {client.confirmedCount} · {formatCurrencyCOP(client.totalSpent)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenWhatsAppFollowUp(client)}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-xs font-semibold transition ${
                      notified
                        ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-700"
                        : "bg-emerald-600 text-white hover:bg-emerald-500"
                    }`}
                  >
                    {notified ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        Recordatorio abierto
                      </>
                    ) : (
                      <>
                        <MessageCircle className="h-4 w-4" />
                        Recordar corte por WhatsApp
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={sendingPhone === client.phone}
                    onClick={() => handleAutoBotSendFollowUp(client)}
                    title="Enviar directo con el WhatsApp automático del negocio (si está conectado)"
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#d4af37]/40 bg-[#d4af37]/12 px-3 py-2.5 text-xs font-semibold text-[#9a7414] hover:bg-[#d4af37]/20 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sendingPhone === client.phone ? "Enviando..." : "Bot auto"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {filteredClients.length === 0 && (
          <div className="mt-4 rounded-xl border border-dashed border-stone-300 p-8 text-center text-xs text-[#64625a]">
            No hay clientes que coincidan con este filtro todavía.
          </div>
        )}
      </section>
    </div>
  );
}
