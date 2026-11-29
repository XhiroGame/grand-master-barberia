"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Lock,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import type {
  Appointment,
  AppointmentStatus,
  ExpandedBlockOccurrence,
  ScheduleBlock,
  WorkingHour,
} from "@/lib/types";
import {
  addDaysYMD,
  DAY_SHORT_ES,
  formatDateShortSpanish,
  formatDateSpanish,
  formatDateYMD,
  formatTime12h,
  getWeekdayOfYMD,
  getWeekStartMonday,
  timeToMinutes,
} from "@/lib/datetime";
import { APPOINTMENT_STATUS_META, BLOCKED_STATUS_META } from "@/lib/status";

interface AdminCalendarViewProps {
  weekStart: string; // Monday YYYY-MM-DD
  onChangeWeekStart: (newMonday: string) => void;
  appointments: Appointment[];
  blocks: ScheduleBlock[];
  blockOccurrences: ExpandedBlockOccurrence[];
  workingHours: WorkingHour[];
  onSelectAppointment: (appt: Appointment) => void;
  onCreateBlock: (defaultDate?: string) => void;
  onEditBlock: (block: ScheduleBlock) => void;
  onDeleteBlock: (block: ScheduleBlock) => Promise<void>;
}

const HOUR_HEIGHT_PX = 68;

const ALL_STATUSES: AppointmentStatus[] = [
  "confirmed",
  "pending_review",
  "rejected",
  "cancelled_by_client",
  "cancelled_by_barber",
];

export default function AdminCalendarView({
  weekStart,
  onChangeWeekStart,
  appointments,
  blocks,
  blockOccurrences,
  workingHours,
  onSelectAppointment,
  onCreateBlock,
  onEditBlock,
  onDeleteBlock,
}: AdminCalendarViewProps) {
  const [viewMode, setViewMode] = useState<"week" | "day">("week");
  const [focusedDate, setFocusedDate] = useState<string>(() => formatDateYMD(new Date()));

  // On mobile phones (<640px), default to Day view so the barber doesn't have to scroll a 7-column grid sideways
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 640) {
      setViewMode("day");
    }
  }, []);
  const [visibleStatuses, setVisibleStatuses] = useState<Record<string, boolean>>({
    confirmed: true,
    pending_review: true,
    rejected: true,
    cancelled_by_client: true,
    cancelled_by_barber: true,
    blocked: true,
  });

  const [selectedBlockOcc, setSelectedBlockOcc] =
    useState<ExpandedBlockOccurrence | null>(null);
  const [confirmDeleteBlock, setConfirmDeleteBlock] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysYMD(weekStart, i)),
    [weekStart]
  );

  const visibleDays = useMemo(() => {
    if (viewMode === "day") return [focusedDate];
    return weekDays;
  }, [viewMode, weekDays, focusedDate]);

  const { startHour, endHour, totalMinutes, gridHeightPx, hours } = useMemo(() => {
    let minH = 8;
    let maxH = 19;
    for (const wh of workingHours) {
      if (!wh.is_working) continue;
      const sh = Math.floor(timeToMinutes(wh.start_time) / 60);
      const eh = Math.ceil(timeToMinutes(wh.end_time) / 60);
      if (sh < minH) minH = sh;
      if (eh > maxH) maxH = eh;
    }
    for (const a of appointments) {
      const sh = Math.floor(timeToMinutes(a.start_datetime.slice(11, 16)) / 60);
      const eh = Math.ceil(timeToMinutes(a.end_datetime.slice(11, 16)) / 60);
      if (sh < minH) minH = sh;
      if (eh > maxH) maxH = eh;
    }
    const hrs = Array.from({ length: maxH - minH }, (_, i) => minH + i);
    return {
      startHour: minH,
      endHour: maxH,
      totalMinutes: (maxH - minH) * 60,
      gridHeightPx: (maxH - minH) * HOUR_HEIGHT_PX,
      hours: hrs,
    };
  }, [workingHours, appointments]);

  const todayYMD = formatDateYMD(new Date());

  function jumpToDate(targetDate: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return;
    setFocusedDate(targetDate);
    onChangeWeekStart(getWeekStartMonday(targetDate));
  }

  function shiftWeek(deltaDays: number) {
    const nextWeekStart = addDaysYMD(weekStart, deltaDays);
    onChangeWeekStart(nextWeekStart);
    setFocusedDate((prev) => addDaysYMD(prev, deltaDays));
  }

  function toggleFilter(key: string) {
    setVisibleStatuses((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function calcTopAndHeight(startDT: string, endDT: string) {
    const startM = Math.max(startHour * 60, timeToMinutes(startDT.slice(11, 16)));
    const endM = Math.min(endHour * 60, timeToMinutes(endDT.slice(11, 16)));
    const clampedEnd = Math.max(startM + 20, endM);
    const top = ((startM - startHour * 60) / totalMinutes) * gridHeightPx;
    const height = ((clampedEnd - startM) / totalMinutes) * gridHeightPx;
    return { top, height };
  }

  const selectedRawBlock = selectedBlockOcc
    ? blocks.find((b) => b.id === selectedBlockOcc.block_id) || null
    : null;

  async function handleConfirmDeleteBlock() {
    if (!selectedRawBlock) return;
    setDeleting(true);
    try {
      await onDeleteBlock(selectedRawBlock);
      setSelectedBlockOcc(null);
      setConfirmDeleteBlock(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Calendar Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (viewMode === "week") {
                shiftWeek(-7);
              } else {
                const prev = addDaysYMD(focusedDate, -1);
                jumpToDate(prev);
              }
            }}
            className="rounded-lg border border-stone-300 bg-[#f6f5f2] p-2 text-[#18181b] hover:border-[#d4af37]/50"
            aria-label="Periodo anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => jumpToDate(formatDateYMD(new Date()))}
            className="rounded-lg border border-[#d4af37]/35 bg-[#f6f5f2] px-3 py-2 text-xs font-medium text-[#9a7414] hover:bg-[#e6e4dc]"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={() => {
              if (viewMode === "week") {
                shiftWeek(7);
              } else {
                const next = addDaysYMD(focusedDate, 1);
                jumpToDate(next);
              }
            }}
            className="rounded-lg border border-stone-300 bg-[#f6f5f2] p-2 text-[#18181b] hover:border-[#d4af37]/50"
            aria-label="Periodo siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <label className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1.5 text-xs text-[#64625a] focus-within:border-[#d4af37]">
            <Calendar className="h-3.5 w-3.5 text-[#d4af37]" />
            <span className="hidden sm:inline">Ir a:</span>
            <input
              type="date"
              value={focusedDate}
              onChange={(e) => jumpToDate(e.target.value)}
              aria-label="Buscar fecha en el calendario"
              className="bg-transparent text-xs text-[#18181b] outline-none [color-scheme:light]"
            />
          </label>

          <h2 className="font-display ml-2 text-xl font-semibold text-[#18181b] sm:text-2xl">
            {viewMode === "week"
              ? `${formatDateShortSpanish(weekStart)} – ${formatDateShortSpanish(addDaysYMD(weekStart, 6))}`
              : formatDateSpanish(focusedDate)}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-stone-200 bg-[#f6f5f2] p-1">
            <button
              type="button"
              onClick={() => setViewMode("week")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                viewMode === "week"
                  ? "bg-[#d4af37] text-[#0a0a0b]"
                  : "text-[#64625a] hover:text-[#18181b]"
              }`}
            >
              Semana
            </button>
            <button
              type="button"
              onClick={() => setViewMode("day")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                viewMode === "day"
                  ? "bg-[#d4af37] text-[#0a0a0b]"
                  : "text-[#64625a] hover:text-[#18181b]"
              }`}
            >
              Día
            </button>
          </div>

          <button
            type="button"
            onClick={() => onCreateBlock(viewMode === "day" ? focusedDate : todayYMD)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-3.5 py-2 text-xs font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868]"
          >
            <Plus className="h-4 w-4" />
            Bloquear horario
          </button>
        </div>
      </div>

      {/* 6-State Color Legend & Interactive Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white shadow-xs px-4 py-3">
        <span className="mr-1 text-xs font-medium text-[#64625a]">Estados:</span>
        {ALL_STATUSES.map((st) => {
          const meta = APPOINTMENT_STATUS_META[st];
          const active = visibleStatuses[st];
          return (
            <button
              key={st}
              type="button"
              onClick={() => toggleFilter(st)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                active
                  ? meta.badgeClass
                  : "border-stone-200 bg-transparent text-[#64625a]/60 line-through"
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: meta.dotColor }}
              />
              {meta.label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => toggleFilter("blocked")}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
            visibleStatuses.blocked
              ? BLOCKED_STATUS_META.badgeClass
              : "border-stone-200 bg-transparent text-[#64625a]/60 line-through"
          }`}
        >
          <Lock className="h-3 w-3" />
          {BLOCKED_STATUS_META.label}
        </button>
      </div>

      {/* Mobile & Day-View Quick 7-Day Touch Strip + Multi-Week/Date Jump */}
      <div className="space-y-2 rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-2.5 sm:hidden">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => shiftWeek(-7)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1.5 text-[11px] font-medium text-[#18181b] active:scale-[0.98]"
          >
            <ChevronLeft className="h-3.5 w-3.5 text-[#d4af37]" />
            Sem. ant.
          </button>
          <input
            type="date"
            value={focusedDate}
            onChange={(e) => {
              jumpToDate(e.target.value);
              setViewMode("day");
            }}
            aria-label="Elegir cualquier fecha"
            className="min-w-0 flex-1 rounded-lg border border-[#d4af37]/35 bg-[#f6f5f2] px-2 py-1.5 text-center text-[11px] font-medium text-[#9a7414] outline-none [color-scheme:light]"
          />
          <button
            type="button"
            onClick={() => shiftWeek(7)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1.5 text-[11px] font-medium text-[#18181b] active:scale-[0.98]"
          >
            Sem. sig.
            <ChevronRight className="h-3.5 w-3.5 text-[#d4af37]" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {weekDays.map((d) => {
            const wd = getWeekdayOfYMD(d);
            const active = focusedDate === d;
            const isToday = d === todayYMD;
            const count = appointments.filter(
              (a) =>
                a.start_datetime.slice(0, 10) === d &&
                (a.status === "confirmed" || a.status === "pending_review")
            ).length;
            return (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setFocusedDate(d);
                  setViewMode("day");
                }}
                className={`flex flex-col items-center rounded-lg border py-1.5 text-xs transition ${
                  active
                    ? "border-[#d4af37] bg-[#d4af37] font-bold text-[#0a0a0b]"
                    : isToday
                      ? "border-[#d4af37]/50 bg-[#d4af37]/10 text-[#9a7414]"
                      : "border-stone-200 bg-[#f1f0ec] text-[#18181b]"
                }`}
              >
                <span className="text-[10px] opacity-80">{DAY_SHORT_ES[wd]}</span>
                <span className="tabular-nums text-sm font-semibold">{d.slice(8, 10)}</span>
                {count > 0 && (
                  <span
                    className={`mt-0.5 rounded-full px-1.5 text-[9px] font-bold ${
                      active ? "bg-[#f6f5f2] text-[#9a7414]" : "bg-[#d4af37]/20 text-[#9a7414]"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="overflow-x-auto rounded-xl border border-[#d4af37]/20 bg-white shadow-xs">
        <div className={viewMode === "week" ? "min-w-[820px]" : "min-w-full"}>
          {/* Column Headers */}
          <div
            className="grid border-b border-stone-200 bg-[#f1f0ec]"
            style={{
              gridTemplateColumns: `72px repeat(${visibleDays.length}, minmax(0, 1fr))`,
            }}
          >
            <div className="border-r border-stone-200 p-3 text-center text-[11px] font-medium text-[#64625a]">
              Hora
            </div>
            {visibleDays.map((date) => {
              const wd = getWeekdayOfYMD(date);
              const wh = workingHours.find((w) => w.day_of_week === wd);
              const isClosed = wh ? wh.is_working === 0 : wd === 0;
              const isToday = date === todayYMD;
              const dayBlockCount = blockOccurrences.filter((b) => b.date === date).length;
              const hasFullDayBlock = blockOccurrences.some(
                (b) => b.date === date && b.block_scope === "full_day"
              );
              const dayApptCount = appointments.filter(
                (a) => a.start_datetime.slice(0, 10) === date
              ).length;
              return (
                <button
                  key={date}
                  type="button"
                  onClick={() => {
                    setFocusedDate(date);
                    if (viewMode === "week") setViewMode("day");
                  }}
                  className={`border-r border-stone-200 p-3 text-left transition last:border-r-0 hover:bg-stone-200/60 ${
                    isToday ? "bg-[#d4af37]/10" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-[#64625a]">
                      {DAY_SHORT_ES[wd]}
                    </span>
                    {isClosed ? (
                      <span className="rounded bg-stone-300/70 px-1.5 py-0.5 text-[10px] text-[#64625a]">
                        Cerrado
                      </span>
                    ) : hasFullDayBlock ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                        <Lock className="h-2.5 w-2.5" />
                        Bloq.
                      </span>
                    ) : dayBlockCount > 0 ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-700">
                        <Lock className="h-2.5 w-2.5" />
                        {dayBlockCount}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <p
                      className={`tabular-nums text-base font-semibold ${
                        isToday ? "text-[#9a7414]" : "text-[#18181b]"
                      }`}
                    >
                      {date.slice(8, 10)} / {date.slice(5, 7)}
                    </p>
                    {dayApptCount > 0 && (
                      <span className="tabular-nums text-[10px] text-[#64625a]">
                        {dayApptCount} {dayApptCount === 1 ? "cita" : "citas"}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Time Body */}
          <div
            className="grid"
            style={{
              gridTemplateColumns: `72px repeat(${visibleDays.length}, minmax(0, 1fr))`,
            }}
          >
            {/* Hours Ruler */}
            <div className="relative border-r border-stone-200 bg-[#f1f0ec]" style={{ height: gridHeightPx }}>
              {hours.map((h, idx) => (
                <div
                  key={h}
                  style={{ top: idx * HOUR_HEIGHT_PX, height: HOUR_HEIGHT_PX }}
                  className="tabular-nums absolute inset-x-0 border-b border-stone-200/80 pr-2 pt-1 text-right text-[11px] text-[#64625a]"
                >
                  {formatTime12h(`${String(h).padStart(2, "0")}:00`)}
                </div>
              ))}
            </div>

            {/* Day Columns */}
            {visibleDays.map((date) => {
              const wd = getWeekdayOfYMD(date);
              const wh = workingHours.find((w) => w.day_of_week === wd);
              const isClosed = wh ? wh.is_working === 0 : wd === 0;

              const dayBlocks = visibleStatuses.blocked
                ? blockOccurrences.filter((b) => b.date === date)
                : [];
              const dayAppts = appointments.filter(
                (a) => a.start_datetime.slice(0, 10) === date && visibleStatuses[a.status]
              );

              return (
                <div
                  key={date}
                  style={{ height: gridHeightPx }}
                  className={`relative border-r border-stone-200 last:border-r-0 ${
                    isClosed ? "bg-[#0c0c0e]/90" : "bg-white shadow-xs"
                  }`}
                >
                  {/* Hour horizontal guide lines */}
                  {hours.map((h, idx) => (
                    <div
                      key={h}
                      style={{ top: idx * HOUR_HEIGHT_PX, height: HOUR_HEIGHT_PX }}
                      className="pointer-events-none absolute inset-x-0 border-b border-stone-200/80"
                    />
                  ))}

                  {/* Blocked Time Intervals */}
                  {dayBlocks.map((occ) => {
                    const { top, height } = calcTopAndHeight(
                      occ.start_datetime,
                      occ.end_datetime
                    );
                    return (
                      <button
                        key={`blk-${occ.block_id}-${occ.date}-${occ.start_datetime}`}
                        type="button"
                        onClick={() => {
                          setSelectedBlockOcc(occ);
                          setConfirmDeleteBlock(false);
                        }}
                        style={{ top: top + 1, height: Math.max(28, height - 2) }}
                        className="blocked-stripe absolute inset-x-1 z-10 overflow-hidden rounded-lg border-l-4 px-2 py-1 text-left transition hover:brightness-115"
                      >
                        <div className="flex items-center gap-1 text-[11px] font-semibold text-rose-800">
                          <Lock className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {occ.block_scope === "full_day" ? "Día bloqueado" : "Bloqueado"}
                          </span>
                          {occ.block_type === "recurring" && (
                            <Repeat className="ml-auto h-3 w-3 shrink-0 opacity-80" />
                          )}
                        </div>
                        {height >= 44 && (
                          <p className="truncate text-[10px] text-rose-900/85">
                            {occ.reason || "Sin motivo especificado"}
                          </p>
                        )}
                      </button>
                    );
                  })}

                  {/* Appointments (side-by-side layout when overlapping historical & active appointments share a slot) */}
                  {dayAppts.map((appt) => {
                    const { top, height } = calcTopAndHeight(
                      appt.start_datetime,
                      appt.end_datetime
                    );
                    const meta = APPOINTMENT_STATUS_META[appt.status];
                    const overlappingGroup = dayAppts.filter(
                      (other) =>
                        other.start_datetime < appt.end_datetime &&
                        other.end_datetime > appt.start_datetime
                    );
                    const colCount = overlappingGroup.length;
                    const colIdx = overlappingGroup.findIndex((o) => o.id === appt.id);
                    const widthPct = 100 / colCount;
                    const leftPct = colIdx * widthPct;
                    return (
                      <button
                        key={appt.id}
                        type="button"
                        onClick={() => onSelectAppointment(appt)}
                        style={{
                          top: top + 2,
                          height: Math.max(30, height - 4),
                          left: `calc(${leftPct}% + 4px)`,
                          width: `calc(${widthPct}% - 8px)`,
                        }}
                        className={`absolute z-20 overflow-hidden rounded-lg px-2 py-1 text-left shadow-md transition ${meta.calendarClass}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-xs font-semibold">
                            {appt.client_name}
                          </span>
                          <span className="tabular-nums shrink-0 text-[10px] opacity-85">
                            {appt.start_datetime.slice(11, 16)}
                          </span>
                        </div>
                        {height >= 46 && (
                          <p className="truncate text-[10px] opacity-85">
                            {appt.service_name} · {meta.shortLabel}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Block Detail & Administration Modal */}
      {selectedBlockOcc && selectedRawBlock && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-400/40 bg-white shadow-xs p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-stone-200 pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-rose-400/40 bg-rose-500/15 text-rose-700">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-2xl font-semibold text-[#18181b]">
                    Horario bloqueado
                  </h3>
                  <p className="text-xs text-rose-700">
                    {selectedRawBlock.block_type === "recurring"
                      ? "Bloqueo recurrente"
                      : "Bloqueo único"}{" "}
                    ·{" "}
                    {selectedRawBlock.block_scope === "full_day"
                      ? "Día completo"
                      : "Rango de horas"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBlockOcc(null)}
                className="text-[#64625a] hover:text-[#18181b]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-sm">
              <div>
                <dt className="text-xs text-[#64625a]">Barbero</dt>
                <dd className="font-medium">{selectedRawBlock.barber_name}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#64625a]">Franja afectada</dt>
                <dd className="tabular-nums font-medium text-[#9a7414]">
                  {formatDateSpanish(selectedBlockOcc.date)}
                  {selectedRawBlock.block_scope === "time_range" &&
                    ` · ${formatTime12h(selectedBlockOcc.start_datetime.slice(11, 16))} – ${formatTime12h(selectedBlockOcc.end_datetime.slice(11, 16))}`}
                </dd>
              </div>
              {selectedRawBlock.block_type === "recurring" && (
                <div>
                  <dt className="text-xs text-[#64625a]">Recurrencia</dt>
                  <dd className="text-xs text-[#18181b]">
                    {selectedRawBlock.recurrence_pattern === "daily"
                      ? "Todos los días"
                      : `Semanal: ${(selectedRawBlock.recurrence_days || [])
                          .map((d) => DAY_SHORT_ES[d])
                          .join(", ")}`}
                    {selectedRawBlock.recurrence_until
                      ? ` (hasta ${selectedRawBlock.recurrence_until})`
                      : " (sin fecha límite)"}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-[#64625a]">Motivo del bloqueo</dt>
                <dd className="mt-1 rounded-lg border border-stone-200 bg-[#f6f5f2] p-3 text-xs text-[#18181b]">
                  {selectedRawBlock.reason || "Sin motivo registrado"}
                </dd>
              </div>
              <div className="text-xs text-[#64625a]">
                Creado por <strong>{selectedRawBlock.created_by_name}</strong> · Última modificación:{" "}
                {new Date(selectedRawBlock.updated_at).toLocaleString("es-CO")}
              </div>
            </dl>

            {confirmDeleteBlock ? (
              <div className="mt-5 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5">
                <p className="text-xs font-medium text-red-800">
                  ¿Eliminar este bloqueo? El horario volverá a quedar disponible para los clientes.
                </p>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteBlock(false)}
                    className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-[#18181b]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleConfirmDeleteBlock}
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                  >
                    {deleting ? "Eliminando..." : "Sí, eliminar bloqueo"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-stone-200 pt-4">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteBlock(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Eliminar bloqueo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedRawBlock;
                    setSelectedBlockOcc(null);
                    onEditBlock(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Editar bloqueo
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
