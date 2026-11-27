import type { ExpandedBlockOccurrence, ScheduleBlock, WorkingHour } from "./types";

export const DAY_NAMES_ES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
] as const;

export const DAY_SHORT_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] as const;

export const MONTH_NAMES_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export const BUSINESS_TIMEZONE = "America/Bogota";

function getBusinessDateParts(date: Date): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const hour = map.hour === "24" ? "00" : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
  };
}

export function formatDateYMD(date: Date): string {
  const { year, month, day } = getBusinessDateParts(date);
  return `${year}-${month}-${day}`;
}

export function formatLocalDateTime(date: Date): string {
  const { year, month, day, hour, minute } = getBusinessDateParts(date);
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

export function parseYMD(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function getWeekdayOfYMD(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0, 0)).getUTCDay();
}

export function addDaysYMD(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0, 0));
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function addMinutesToLocalDateTime(dt: string, minutes: number): string {
  const [datePart, timePart] = dt.split("T");
  const total = timeToMinutes(timePart) + minutes;
  const dayOffset = Math.floor(total / 1440);
  const rem = ((total % 1440) + 1440) % 1440;
  const newDate = dayOffset === 0 ? datePart : addDaysYMD(datePart, dayOffset);
  return `${newDate}T${minutesToTime(rem)}`;
}

export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function enumerateDates(startYMD: string, endYMD: string): string[] {
  const dates: string[] = [];
  let cursor = startYMD;
  let guard = 0;
  while (cursor <= endYMD && guard < 400) {
    dates.push(cursor);
    cursor = addDaysYMD(cursor, 1);
    guard++;
  }
  return dates;
}

export function formatTime12h(hhmm: string): string {
  const [hRaw, m] = hhmm.split(":").map(Number);
  const suffix = hRaw >= 12 ? "p. m." : "a. m.";
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h12}:${pad2(m)} ${suffix}`;
}

export function formatDateSpanish(ymd: string): string {
  const d = parseYMD(ymd);
  return `${DAY_NAMES_ES[d.getDay()]}, ${d.getDate()} de ${MONTH_NAMES_ES[d.getMonth()]} de ${d.getFullYear()}`;
}

export function formatDateShortSpanish(ymd: string): string {
  const d = parseYMD(ymd);
  return `${DAY_SHORT_ES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES_ES[d.getMonth()].slice(0, 3)}`;
}

export function formatDateTimeSpanish(dt: string): string {
  const [datePart, timePart] = dt.split("T");
  return `${formatDateShortSpanish(datePart)} · ${formatTime12h(timePart)}`;
}

export function getWeekStartMonday(ymd: string): string {
  const day = getWeekdayOfYMD(ymd); // 0=Sun, 1=Mon
  const diff = day === 0 ? -6 : 1 - day;
  return addDaysYMD(ymd, diff);
}

/**
 * Expands one-time and recurring blocks into concrete date occurrences
 * intersecting [rangeStartDate, rangeEndDate] (inclusive YYYY-MM-DD).
 */
export function expandBlocksForRange(
  blocks: ScheduleBlock[],
  rangeStartDate: string,
  rangeEndDate: string
): ExpandedBlockOccurrence[] {
  const occurrences: ExpandedBlockOccurrence[] = [];
  const days = enumerateDates(rangeStartDate, rangeEndDate);

  for (const block of blocks) {
    if (!block.is_active) continue;

    if (block.block_type === "one_time") {
      const bStartDate = block.start_datetime.slice(0, 10);
      const bEndDate = block.end_datetime.slice(0, 10);
      const bStartTime = block.start_datetime.slice(11, 16);
      const bEndTime = block.end_datetime.slice(11, 16);

      for (const date of days) {
        if (date < bStartDate || date > bEndDate) continue;
        const dayStart =
          block.block_scope === "full_day"
            ? `${date}T00:00`
            : date === bStartDate
              ? `${date}T${bStartTime}`
              : `${date}T00:00`;
        const dayEnd =
          block.block_scope === "full_day"
            ? `${date}T23:59`
            : date === bEndDate
              ? `${date}T${bEndTime}`
              : `${date}T23:59`;

        if (dayEnd > dayStart) {
          occurrences.push({
            block_id: block.id,
            barber_id: block.barber_id,
            barber_name: block.barber_name,
            block_scope: block.block_scope,
            block_type: block.block_type,
            date,
            start_datetime: dayStart,
            end_datetime: dayEnd,
            reason: block.reason,
            recurrence_pattern: null,
            recurrence_days: null,
            recurrence_until: null,
            created_by_name: block.created_by_name,
          });
        }
      }
    } else if (block.block_type === "recurring") {
      const startDate = block.start_datetime.slice(0, 10);
      const startTime = block.block_scope === "full_day" ? "00:00" : block.start_datetime.slice(11, 16);
      const endTime = block.block_scope === "full_day" ? "23:59" : block.end_datetime.slice(11, 16);
      const allowedDays = block.recurrence_days ?? [];

      for (const date of days) {
        if (date < startDate) continue;
        if (block.recurrence_until && date > block.recurrence_until) continue;

        const wd = getWeekdayOfYMD(date);
        const matches =
          block.recurrence_pattern === "daily" ||
          (block.recurrence_pattern === "weekly" && allowedDays.includes(wd));

        if (!matches) continue;

        occurrences.push({
          block_id: block.id,
          barber_id: block.barber_id,
          barber_name: block.barber_name,
          block_scope: block.block_scope,
          block_type: block.block_type,
          date,
          start_datetime: `${date}T${startTime}`,
          end_datetime: `${date}T${endTime}`,
          reason: block.reason,
          recurrence_pattern: block.recurrence_pattern,
          recurrence_days: block.recurrence_days,
          recurrence_until: block.recurrence_until,
          created_by_name: block.created_by_name,
        });
      }
    }
  }

  return occurrences;
}

export function buildWhatsAppCancellationMessage(
  clientName: string,
  bookingUrl: string
): string {
  return `Hola, ${clientName}. Te informamos que, debido a un inconveniente, no podremos atenderte en el horario que habías reservado. Lamentamos los inconvenientes ocasionados. Puedes ingresar nuevamente al siguiente enlace para seleccionar otro horario disponible: ${bookingUrl}.`;
}

export function normalizeColombianPhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  // Default country code +57 if 10-digit local Colombian number, otherwise keep as entered
  return digits.length === 10 && digits.startsWith("3") ? `57${digits}` : digits;
}

export function buildWhatsAppUrl(phone: string, message: string): string {
  const normalized = normalizeColombianPhone(phone);
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

/**
 * Formats the barber's active working hours into a concise human-readable Spanish summary
 * so the client portal and QR card always reflect changes saved in /admin.
 */
export function formatWorkingHoursSummary(workingHours: WorkingHour[]): string {
  const active = workingHours
    .filter((w) => w.is_working === 1)
    .sort((a, b) => {
      const orderA = a.day_of_week === 0 ? 7 : a.day_of_week;
      const orderB = b.day_of_week === 0 ? 7 : b.day_of_week;
      return orderA - orderB;
    });

  if (active.length === 0) {
    return "Agenda cerrada temporalmente";
  }

  const first = active[0];
  const allSameHours = active.every(
    (w) => w.start_time === first.start_time && w.end_time === first.end_time
  );

  const isContiguousFromMonday =
    active[0].day_of_week === 1 &&
    active.every((w, idx) => (w.day_of_week === 0 ? 7 : w.day_of_week) === idx + 1);

  const daysLabel =
    isContiguousFromMonday && active.length >= 3
      ? `${DAY_SHORT_ES[active[0].day_of_week]} – ${DAY_SHORT_ES[active[active.length - 1].day_of_week]}`
      : active.map((w) => DAY_SHORT_ES[w.day_of_week]).join(", ");

  if (allSameHours) {
    return `${daysLabel} · ${formatTime12h(first.start_time)} a ${formatTime12h(first.end_time)}`;
  }

  return `${daysLabel} · ${formatTime12h(first.start_time)} a ${formatTime12h(first.end_time)} (horario variable según día)`;
}

export interface RestOfDayPlan {
  today: string;
  nowTime: string; // HH:mm
  closeTime: string; // HH:mm (effective end time > startTime)
  configuredCloseTime: string; // HH:mm from working hours
  alreadyPastConfiguredClose: boolean;
  upcomingCount: number;
  lastAppointmentEndTime: string | null; // HH:mm
  recommendedStartTime: string; // HH:mm (after last appt if ahead, else nowTime)
  immediateStartTime: string; // HH:mm (nowTime)
}

/**
 * Computes a smart "block rest of today" plan based on current time,
 * today's configured closing time, and active appointments still ahead today.
 */
export function computeRestOfDayBlockPlan(input: {
  nowLocal: string; // YYYY-MM-DDTHH:mm
  configuredCloseTime?: string; // HH:mm, default 18:00
  activeTodayAppointments: Array<{
    start_datetime: string;
    end_datetime: string;
  }>;
}): RestOfDayPlan {
  const today = input.nowLocal.slice(0, 10);
  const rawNowTime = input.nowLocal.slice(11, 16);
  const configuredCloseTime = input.configuredCloseTime || "18:00";

  // Clamp immediateStartTime so endTime can always be strictly greater (max 23:58)
  const nowMins = Math.min(timeToMinutes(rawNowTime), 23 * 60 + 58);
  const immediateStartTime = minutesToTime(nowMins);

  // Appointments on today whose end_datetime is strictly after nowLocal
  const upcoming = input.activeTodayAppointments
    .filter(
      (a) =>
        a.start_datetime.slice(0, 10) === today &&
        a.end_datetime > input.nowLocal
    )
    .sort((a, b) => a.end_datetime.localeCompare(b.end_datetime));

  const lastAppt = upcoming.length > 0 ? upcoming[upcoming.length - 1] : null;
  const lastAppointmentEndTime = lastAppt
    ? lastAppt.end_datetime.slice(11, 16)
    : null;

  const lastEndMins = lastAppointmentEndTime
    ? Math.min(timeToMinutes(lastAppointmentEndTime), 23 * 60 + 58)
    : null;

  const configuredCloseMins = timeToMinutes(configuredCloseTime);
  const alreadyPastConfiguredClose = nowMins >= configuredCloseMins;

  // Recommended start: right after the last scheduled client ahead today (if any), else right now
  const recommendedMins =
    lastEndMins !== null && lastEndMins > nowMins ? lastEndMins : nowMins;
  const recommendedStartTime = minutesToTime(recommendedMins);

  // Effective end time: configured close if strictly after recommended start, otherwise 23:59
  const effectiveCloseMins =
    configuredCloseMins > recommendedMins ? configuredCloseMins : 23 * 60 + 59;
  const closeTime = minutesToTime(effectiveCloseMins);

  return {
    today,
    nowTime: immediateStartTime,
    closeTime,
    configuredCloseTime,
    alreadyPastConfiguredClose,
    upcomingCount: upcoming.length,
    lastAppointmentEndTime,
    recommendedStartTime,
    immediateStartTime,
  };
}
