"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Clock, Copy, Save, Sparkles } from "lucide-react";
import type { WorkingHour } from "@/lib/types";
import { DAY_NAMES_ES, formatTime12h, minutesToTime, timeToMinutes } from "@/lib/datetime";

interface WorkingHoursEditorProps {
  workingHours: WorkingHour[];
  onChange: (next: WorkingHour[]) => void;
  onSave: () => Promise<boolean>;
  saving: boolean;
  savedMsg: string | null;
}

const BASE_TIME_OPTIONS: string[] = [];
for (let mins = 6 * 60; mins <= 23 * 60 + 30; mins += 30) {
  BASE_TIME_OPTIONS.push(minutesToTime(mins));
}

const QUICK_PRESETS = [
  { label: "8 a. m. – 7 p. m.", start: "08:00", end: "19:00" },
  { label: "8 a. m. – 6 p. m.", start: "08:00", end: "18:00" },
  { label: "9 a. m. – 7 p. m.", start: "09:00", end: "19:00" },
  { label: "9 a. m. – 8 p. m.", start: "09:00", end: "20:00" },
] as const;

// Natural Spanish workweek order: Monday (1) .. Saturday (6), Sunday (0)
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function buildTimeOptions(currentValue: string): string[] {
  if (!currentValue || BASE_TIME_OPTIONS.includes(currentValue)) {
    return BASE_TIME_OPTIONS;
  }
  return [...BASE_TIME_OPTIONS, currentValue].sort();
}

export default function WorkingHoursEditor({
  workingHours,
  onChange,
  onSave,
  saving,
  savedMsg,
}: WorkingHoursEditorProps) {
  const firstActive = workingHours.find((w) => w.is_working === 1);
  const [bulkStart, setBulkStart] = useState<string>(firstActive?.start_time || "08:00");
  const [bulkEnd, setBulkEnd] = useState<string>(firstActive?.end_time || "19:00");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (dirty) return;
    const active = workingHours.find((w) => w.is_working === 1);
    if (active) {
      setBulkStart(active.start_time);
      setBulkEnd(active.end_time);
    }
  }, [workingHours, dirty]);

  const orderedHours = useMemo(() => {
    const byDay = new Map(workingHours.map((w) => [w.day_of_week, w]));
    return DAY_ORDER.map((d) => byDay.get(d)).filter(Boolean) as WorkingHour[];
  }, [workingHours]);

  function updateHours(next: WorkingHour[]) {
    setDirty(true);
    onChange(next);
  }

  function ensureValidPair(start: string, end: string): { start: string; end: string } {
    const sMins = timeToMinutes(start);
    const eMins = timeToMinutes(end);
    if (eMins > sMins) return { start, end };
    const bumpedEnd = Math.min(23 * 60 + 30, sMins + 60);
    return { start, end: minutesToTime(bumpedEnd) };
  }

  function applyBulkToMonSat(start = bulkStart, end = bulkEnd) {
    const pair = ensureValidPair(start, end);
    setBulkStart(pair.start);
    setBulkEnd(pair.end);
    updateHours(
      workingHours.map((w) =>
        w.day_of_week >= 1 && w.day_of_week <= 6
          ? { ...w, is_working: 1, start_time: pair.start, end_time: pair.end }
          : w
      )
    );
  }

  function applyBulkToAllDays(start = bulkStart, end = bulkEnd) {
    const pair = ensureValidPair(start, end);
    setBulkStart(pair.start);
    setBulkEnd(pair.end);
    updateHours(
      workingHours.map((w) => ({
        ...w,
        is_working: 1,
        start_time: pair.start,
        end_time: pair.end,
      }))
    );
  }

  function applyBulkToActive(start = bulkStart, end = bulkEnd) {
    const pair = ensureValidPair(start, end);
    setBulkStart(pair.start);
    setBulkEnd(pair.end);
    updateHours(
      workingHours.map((w) =>
        w.is_working === 1
          ? { ...w, start_time: pair.start, end_time: pair.end }
          : w
      )
    );
  }

  function handleDayToggle(dayOfWeek: number) {
    updateHours(
      workingHours.map((item) =>
        item.day_of_week === dayOfWeek
          ? { ...item, is_working: item.is_working === 1 ? 0 : 1 }
          : item
      )
    );
  }

  function handleDayTimeChange(
    dayOfWeek: number,
    field: "start_time" | "end_time",
    value: string
  ) {
    updateHours(
      workingHours.map((item) => {
        if (item.day_of_week !== dayOfWeek) return item;
        const nextStart = field === "start_time" ? value : item.start_time;
        const nextEnd = field === "end_time" ? value : item.end_time;
        const pair = ensureValidPair(nextStart, nextEnd);
        return { ...item, start_time: pair.start, end_time: pair.end };
      })
    );
  }

  async function handleSaveClick() {
    const ok = await onSave();
    if (ok) setDirty(false);
  }

  return (
    <section className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5">
      <div className="flex items-center justify-between gap-2 border-b border-stone-200 pb-4">
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-[#d4af37]" />
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#18181b]">
              Horario laboral base
            </h2>
            <p className="text-xs text-[#64625a]">
              Cambia varios días a la vez o ajusta cada día en 1 toque.
            </p>
          </div>
        </div>
      </div>

      {/* Bulk Quick Editor */}
      <div className="mt-4 rounded-xl border border-[#d4af37]/25 bg-[#f1f0ec] p-3.5 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-[#9a7414]">
          <Sparkles className="h-3.5 w-3.5" />
          Cambio rápido (varios días a la vez)
        </div>

        {/* One-tap common presets */}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {QUICK_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyBulkToMonSat(p.start, p.end)}
              className="rounded-full border border-stone-300 bg-[#eae8e1] px-2.5 py-1 text-[11px] text-[#18181b]/90 transition hover:border-[#d4af37]/60 hover:text-[#9a7414]"
            >
              Lun–Sáb · {p.label}
            </button>
          ))}
        </div>

        {/* Custom bulk selectors */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            aria-label="Hora de apertura general"
            value={bulkStart}
            onChange={(e) => {
              const pair = ensureValidPair(e.target.value, bulkEnd);
              setBulkStart(pair.start);
              setBulkEnd(pair.end);
            }}
            className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1.5 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
          >
            {buildTimeOptions(bulkStart).map((t) => (
              <option key={t} value={t}>
                {formatTime12h(t)}
              </option>
            ))}
          </select>
          <span className="text-[#64625a]">a</span>
          <select
            aria-label="Hora de cierre general"
            value={bulkEnd}
            onChange={(e) => {
              const pair = ensureValidPair(bulkStart, e.target.value);
              setBulkStart(pair.start);
              setBulkEnd(pair.end);
            }}
            className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1.5 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
          >
            {buildTimeOptions(bulkEnd)
              .filter((t) => t > bulkStart)
              .map((t) => (
                <option key={t} value={t}>
                  {formatTime12h(t)}
                </option>
              ))}
          </select>

          <button
            type="button"
            onClick={() => applyBulkToAllDays()}
            className="rounded-lg bg-[#d4af37] px-2.5 py-1.5 text-[11px] font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
          >
            Aplicar a Lun–Dom (7 días)
          </button>
          <button
            type="button"
            onClick={() => applyBulkToMonSat()}
            className="rounded-lg border border-[#d4af37]/45 bg-[#d4af37]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#9a7414] hover:bg-[#d4af37]/25"
          >
            Aplicar a Lun–Sáb
          </button>
          <button
            type="button"
            onClick={() => applyBulkToActive()}
            className="rounded-lg border border-stone-300 bg-stone-200/60 px-2.5 py-1.5 text-[11px] text-[#18181b]/85 hover:border-[#d4af37]/40 hover:text-[#9a7414]"
          >
            Solo días abiertos
          </button>
        </div>
      </div>

      {/* Individual Days (Mon -> Sat -> Sun) */}
      <div className="mt-4 space-y-2">
        {orderedHours.map((wh) => {
          const isOpen = wh.is_working === 1;
          return (
            <div
              key={wh.day_of_week}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                isOpen
                  ? "border-stone-200 bg-[#f1f0ec]"
                  : "border-stone-200/80 bg-[#efeee8] opacity-75"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleDayToggle(wh.day_of_week)}
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                    isOpen
                      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-700"
                      : "border-stone-300 bg-stone-200/60 text-[#64625a] hover:border-stone-400"
                  }`}
                >
                  {isOpen ? "Abierto" : "Cerrado"}
                </button>
                <span className="min-w-[78px] font-medium text-[#18181b]">
                  {DAY_NAMES_ES[wh.day_of_week]}
                </span>
              </div>

              {isOpen ? (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={`Apertura ${DAY_NAMES_ES[wh.day_of_week]}`}
                    value={wh.start_time}
                    onChange={(e) =>
                      handleDayTimeChange(wh.day_of_week, "start_time", e.target.value)
                    }
                    className="rounded-md border border-stone-300 bg-[#f6f5f2] px-2 py-1 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
                  >
                    {buildTimeOptions(wh.start_time).map((t) => (
                      <option key={t} value={t}>
                        {formatTime12h(t)}
                      </option>
                    ))}
                  </select>
                  <span className="text-[#64625a]">a</span>
                  <select
                    aria-label={`Cierre ${DAY_NAMES_ES[wh.day_of_week]}`}
                    value={wh.end_time}
                    onChange={(e) =>
                      handleDayTimeChange(wh.day_of_week, "end_time", e.target.value)
                    }
                    className="rounded-md border border-stone-300 bg-[#f6f5f2] px-2 py-1 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
                  >
                    {buildTimeOptions(wh.end_time)
                      .filter((t) => t > wh.start_time)
                      .map((t) => (
                        <option key={t} value={t}>
                          {formatTime12h(t)}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    title="Copiar este horario a todos los días abiertos"
                    onClick={() => applyBulkToActive(wh.start_time, wh.end_time)}
                    className="rounded-md border border-stone-200 p-1 text-[#64625a] transition hover:border-[#d4af37]/50 hover:text-[#9a7414]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-[#64625a]/75">No labora</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-5 flex items-center justify-between gap-2">
        {dirty ? (
          <span className="text-xs font-medium text-amber-700">
            Tienes cambios sin guardar
          </span>
        ) : savedMsg ? (
          <span className="text-xs text-emerald-700">{savedMsg}</span>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={saving}
          onClick={handleSaveClick}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
            dirty
              ? "bg-[#d4af37] text-[#0a0a0b] shadow-[0_0_16px_rgba(212,175,55,0.35)] hover:bg-[#e8c868]"
              : "bg-[#d4af37] text-[#0a0a0b] hover:bg-[#e8c868]"
          }`}
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? "Guardando..." : "Guardar horario"}
        </button>
      </div>
    </section>
  );
}
