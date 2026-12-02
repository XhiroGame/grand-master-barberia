"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GrandMasterCrest } from "../GrandMasterLogo";
import {
  Banknote,
  BarChart3,
  Bell,
  Calendar,
  CalendarOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coffee,
  Edit3,
  ExternalLink,
  Lock,
  LogOut,
  MessageCircle,
  Phone,
  Plus,
  QrCode,
  Repeat,
  Save,
  Scissors,
  Search,
  SlidersHorizontal,
  Trash2,
  Zap,
} from "lucide-react";
import type {
  Appointment,
  AppointmentCancellation,
  AuditLog,
  BarberSettings,
  ExpandedBlockOccurrence,
  ScheduleBlock,
  User,
  WaitlistEntry,
  WorkingHour,
} from "@/lib/types";
import {
  addDaysYMD,
  buildWhatsAppCancellationMessage,
  buildWhatsAppUrl,
  computeRestOfDayBlockPlan,
  DAY_SHORT_ES,
  expandBlocksForRange,
  formatDateSpanish,
  formatDateTimeSpanish,
  formatDateYMD,
  formatLocalDateTime,
  formatTime12h,
  getWeekdayOfYMD,
  getWeekStartMonday,
  rangesOverlap,
} from "@/lib/datetime";
import { APPOINTMENT_STATUS_META, formatCurrencyCOP } from "@/lib/status";
import { notifyScheduleChanged, subscribeScheduleChanged } from "@/lib/sync";
import AdminCalendarView from "./AdminCalendarView";
import BlockFormModal, { type BlockFormPreset } from "./BlockFormModal";
import AppointmentDetailModal from "./AppointmentDetailModal";
import AdminSettingsTab from "./AdminSettingsTab";
import WorkingHoursEditor from "./WorkingHoursEditor";
import AdminStatsTab from "./AdminStatsTab";
import ReceiptPreviewModal from "./ReceiptPreviewModal";
import CashBookingModal from "./CashBookingModal";

type AdminTab = "calendar" | "blocks" | "appointments" | "stats" | "settings";

export default function AdminDashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<AdminTab>("calendar");
  const [barbers, setBarbers] = useState<User[]>([]);
  const [selectedBarberId, setSelectedBarberId] = useState<number>(1);
  const [weekStart, setWeekStart] = useState<string>(() =>
    getWeekStartMonday(formatDateYMD(new Date()))
  );

  // Calendar data
  const [calAppointments, setCalAppointments] = useState<Appointment[]>([]);
  const [blocks, setBlocks] = useState<ScheduleBlock[]>([]);
  const [blockOccurrences, setBlockOccurrences] = useState<ExpandedBlockOccurrence[]>([]);
  const [workingHours, setWorkingHours] = useState<WorkingHour[]>([]);
  const [savingHours, setSavingHours] = useState(false);
  const [hoursSavedMsg, setHoursSavedMsg] = useState<string | null>(null);
  const workingHoursDirtyRef = useRef(false);

  const [settings, setSettings] = useState<BarberSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);
  const settingsDirtyRef = useRef(false);

  function handleWorkingHoursChange(next: WorkingHour[]) {
    workingHoursDirtyRef.current = true;
    setHoursSavedMsg(null);
    setWorkingHours(next);
  }

  function handleSettingsChange(next: BarberSettings) {
    settingsDirtyRef.current = true;
    setSettingsSavedMsg(null);
    setSettings(next);
  }

  // Full appointments list
  const [allAppointments, setAllAppointments] = useState<Appointment[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // History & Audit
  const [cancellations, setCancellations] = useState<AppointmentCancellation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Modals & Waitlist
  const [cashModalOpen, setCashModalOpen] = useState(false);
  const [waitlistEntries, setWaitlistEntries] = useState<WaitlistEntry[]>([]);
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<ScheduleBlock | null>(null);
  const [blockDefaultDate, setBlockDefaultDate] = useState<string | undefined>(undefined);
  const [blockPreset, setBlockPreset] = useState<BlockFormPreset | null>(null);
  const [selectedAppt, setSelectedAppt] = useState<Appointment | null>(null);
  const [receiptPreviewAppt, setReceiptPreviewAppt] = useState<Appointment | null>(null);
  const [blockPendingDelete, setBlockPendingDelete] = useState<ScheduleBlock | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 3500);
  }

  useEffect(() => {
    fetch("/api/auth", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { user?: User | null }) => {
        setUser(data.user ?? null);
        if (data.user?.id) setSelectedBarberId(data.user.id);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const refreshData = useCallback(
    async (showSpinner = false) => {
      if (!user) return;
      if (showSpinner) setRefreshing(true);
      const endDate = addDaysYMD(weekStart, 6);

      try {
        const [calRes, apptsRes, histRes, settingsRes, waitlistRes] = await Promise.all([
          fetch(
            `/api/calendar?startDate=${weekStart}&endDate=${endDate}&barberId=${selectedBarberId}`,
            { cache: "no-store" }
          ),
          fetch(`/api/appointments?barberId=${selectedBarberId}`, {
            cache: "no-store",
          }),
          fetch(`/api/history`, { cache: "no-store" }),
          fetch(`/api/settings?barberId=${selectedBarberId}`, {
            cache: "no-store",
          }),
          fetch(`/api/waitlist?barberId=${selectedBarberId}`, {
            cache: "no-store",
          }),
        ]);

        if (calRes.ok) {
          const cal = (await calRes.json()) as {
            appointments: Appointment[];
            blocks: ScheduleBlock[];
            blockOccurrences: ExpandedBlockOccurrence[];
            workingHours: WorkingHour[];
            barbers: User[];
          };
          setCalAppointments(cal.appointments || []);
          setBlocks(cal.blocks || []);
          setBlockOccurrences(cal.blockOccurrences || []);
          if (!workingHoursDirtyRef.current) {
            setWorkingHours(cal.workingHours || []);
          }
          if (cal.barbers?.length) setBarbers(cal.barbers);
        }

        if (apptsRes.ok) {
          const apptsData = (await apptsRes.json()) as { appointments: Appointment[] };
          const list = apptsData.appointments || [];
          setAllAppointments(list);
          setSelectedAppt((prev) =>
            prev ? list.find((a) => a.id === prev.id) ?? prev : null
          );
        }

        if (histRes.ok) {
          const histData = (await histRes.json()) as {
            cancellations: AppointmentCancellation[];
            auditLogs: AuditLog[];
          };
          setCancellations(histData.cancellations || []);
          setAuditLogs(histData.auditLogs || []);
        }

        if (settingsRes.ok) {
          const settingsData = (await settingsRes.json()) as { settings?: BarberSettings };
          if (settingsData.settings && !settingsDirtyRef.current) {
            setSettings(settingsData.settings);
          }
        }

        if (waitlistRes.ok) {
          const wlData = (await waitlistRes.json()) as { entries?: WaitlistEntry[] };
          setWaitlistEntries(wlData.entries || []);
        }
      } finally {
        if (showSpinner) setRefreshing(false);
      }
    },
    [user, weekStart, selectedBarberId]
  );

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  // Live cross-tab & focus sync so new client bookings/cancellations appear immediately in admin
  useEffect(() => {
    if (!user) return;
    return subscribeScheduleChanged(() => {
      refreshData();
    });
  }, [user, refreshData]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { user?: User; error?: string };
      if (!res.ok || !data.user) {
        setLoginError(data.error || "Credenciales inválidas");
      } else {
        setUser(data.user);
        setSelectedBarberId(data.user.id);
      }
    } catch {
      setLoginError("Error de conexión al iniciar sesión.");
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth", { method: "DELETE" });
    setUser(null);
  }

  async function handleDeleteBlock(block: ScheduleBlock) {
    const res = await fetch(`/api/blocks/${block.id}`, { method: "DELETE" });
    if (res.ok) {
      showToast("Bloqueo eliminado y horario liberado.");
      setBlockPendingDelete(null);
      notifyScheduleChanged();
      await refreshData();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      showToast(data.error || "No se pudo eliminar el bloqueo.");
    }
  }

  async function handleSaveWorkingHours(): Promise<boolean> {
    setSavingHours(true);
    setHoursSavedMsg(null);
    try {
      const res = await fetch("/api/working-hours", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: selectedBarberId,
          hours: workingHours.map((w) => ({
            day_of_week: w.day_of_week,
            start_time: w.start_time,
            end_time: w.end_time,
            is_working: w.is_working,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        workingHours?: WorkingHour[];
        error?: string;
      };
      if (res.ok) {
        workingHoursDirtyRef.current = false;
        if (data.workingHours) setWorkingHours(data.workingHours);
        setHoursSavedMsg("Horario laboral actualizado.");
        showToast("Horario laboral guardado en la base de datos.");
        notifyScheduleChanged();
        await refreshData();
        return true;
      } else {
        showToast(data.error || "No se pudo guardar el horario laboral.");
        return false;
      }
    } catch {
      showToast("Error de conexión al guardar el horario.");
      return false;
    } finally {
      setSavingHours(false);
    }
  }

  async function handleSaveSettings() {
    if (!settings) return;
    setSavingSettings(true);
    setSettingsSavedMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: selectedBarberId,
          auto_confirm_bookings: settings.auto_confirm_bookings,
          auto_expire_unpaid_minutes: settings.auto_expire_unpaid_minutes,
          reschedule_min_hours: settings.reschedule_min_hours,
          owner_whatsapp: settings.owner_whatsapp,
          nequi_account: settings.nequi_account,
          bancolombia_account: settings.bancolombia_account,
          daviplata_account: settings.daviplata_account,
          account_holder_name: settings.account_holder_name,
          wa_notify_owner_new_booking: settings.wa_notify_owner_new_booking,
          wa_auto_send_confirm: settings.wa_auto_send_confirm,
          wa_auto_send_cancel: settings.wa_auto_send_cancel,
          wa_auto_send_reminder: settings.wa_auto_send_reminder,
          reminder_hours_before: settings.reminder_hours_before,
          client_notice_enabled: settings.client_notice_enabled,
          client_notice_title: settings.client_notice_title,
          client_notice_body: settings.client_notice_body,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: BarberSettings;
        error?: string;
      };
      if (res.ok) {
        settingsDirtyRef.current = false;
        if (data.settings) setSettings(data.settings);
        setSettingsSavedMsg("Configuración guardada.");
        showToast("Configuración actualizada correctamente.");
        notifyScheduleChanged();
      } else {
        showToast(data.error || "No se pudo guardar la configuración.");
      }
    } catch {
      showToast("Error de conexión al guardar la configuración.");
    } finally {
      setSavingSettings(false);
    }
  }

  function openPresetBlock(preset: BlockFormPreset) {
    setEditingBlock(null);
    setBlockDefaultDate(preset.startDate);
    setBlockPreset(preset);
    setBlockModalOpen(true);
  }

  function openRestOfTodayBlock() {
    const now = new Date();
    const nowLocal = formatLocalDateTime(now);
    const today = nowLocal.slice(0, 10);
    const todayWh = workingHours.find((w) => w.day_of_week === getWeekdayOfYMD(today));
    const configuredCloseTime = todayWh?.is_working ? todayWh.end_time : "19:00";

    const activeToday = allAppointments
      .filter(
        (a) =>
          (a.status === "confirmed" || a.status === "pending_review") &&
          a.start_datetime.slice(0, 10) === today &&
          a.end_datetime > nowLocal
      )
      .sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));

    const plan = computeRestOfDayBlockPlan({
      nowLocal,
      configuredCloseTime,
      activeTodayAppointments: activeToday,
    });

    openPresetBlock({
      blockScope: "time_range",
      blockType: "one_time",
      startDate: plan.today,
      endDate: plan.today,
      startTime: plan.recommendedStartTime,
      endTime: plan.closeTime,
      reason:
        plan.upcomingCount > 0
          ? "Cierre resto de la jornada (después de citas agendadas)"
          : "Imprevisto · cierre resto de la jornada",
      restOfDayContext: {
        nowTime: plan.nowTime,
        configuredCloseTime: plan.configuredCloseTime,
        alreadyPastConfiguredClose: plan.alreadyPastConfiguredClose,
        lastAppointmentEndTime: plan.lastAppointmentEndTime,
        effectiveCloseTime: plan.closeTime,
        upcomingAppointments: activeToday,
      },
    });
  }

  function openFullDayTodayBlock() {
    const today = formatDateYMD(new Date());
    openPresetBlock({
      blockScope: "full_day",
      blockType: "one_time",
      startDate: today,
      endDate: today,
      reason: "Cierre de emergencia hoy",
    });
  }

  function openDailyLunchPreset() {
    const today = formatDateYMD(new Date());
    openPresetBlock({
      blockScope: "time_range",
      blockType: "recurring",
      startDate: today,
      startTime: "12:00",
      endTime: "14:00",
      recurrencePattern: "daily",
      reason: "Horario de almuerzo (12:00 p. m. – 2:00 p. m.)",
    });
  }

  function openWeeklyDayOffPreset() {
    const today = formatDateYMD(new Date());
    openPresetBlock({
      blockScope: "full_day",
      blockType: "recurring",
      startDate: today,
      recurrencePattern: "weekly",
      recurrenceDays: [1],
      reason: "Descanso semanal fijo",
    });
  }

  async function handleQuickWhatsApp(appt: Appointment) {
    const origin = `${window.location.origin}/`;
    const msg =
      appt.status === "confirmed"
        ? [
          `Hola, ${appt.client_name}.`,
          `Tu cita en GrandMaster Barbería quedó CONFIRMADA.`,
          `Código: ${appt.booking_code}`,
          `Servicio: ${appt.service_name || "Corte"}`,
          `Fecha y hora: ${formatDateTimeSpanish(appt.start_datetime)}`,
          `⏱️ Importante: El barbero solamente esperará 5 minutos después de la hora agendada; si no llegas a tiempo, pierdes el turno.`,
          `Para consultar o reagendar tu cita ingresa a: ${origin}`,
        ].join("\n")
        : buildWhatsAppCancellationMessage(appt.client_name, origin);
    const url = buildWhatsAppUrl(appt.client_phone, msg);
    window.open(url, "_blank", "noopener,noreferrer");
    await fetch(`/api/appointments/${appt.id}/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingUrl: origin, markSent: true }),
    });
    await refreshData();
  }

  async function handleQuickConfirmPayment(appt: Appointment) {
    try {
      const res = await fetch(`/api/appointments/${appt.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "confirm" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        appointment?: Appointment;
        error?: string;
      };
      if (res.ok && data.appointment) {
        showToast(`Cita ${appt.booking_code} confirmada correctamente.`);
        notifyScheduleChanged();
        await refreshData();
      } else {
        showToast(data.error || "No se pudo confirmar la cita.");
      }
    } catch {
      showToast("Error de conexión al confirmar la cita.");
    }
  }

  function handleNotifyWaitlistWhatsApp(entry: WaitlistEntry) {
    const origin = `${window.location.origin}/`;
    const msg = [
      `Hola ${entry.client_name} ✂️`,
      `Se acaba de liberar un turno en *GrandMaster Barbería* para el *${formatDateSpanish(entry.desired_date)}*.`,
      entry.preferred_time_note ? `(Tu preferencia anotada: ${entry.preferred_time_note})` : "",
      `Sepáralo antes de que se ocupe aquí: ${origin}`,
    ]
      .filter(Boolean)
      .join("\n");
    const url = buildWhatsAppUrl(entry.client_phone, msg);
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function handleRemoveWaitlistEntry(entryId: number) {
    const res = await fetch(`/api/waitlist?id=${entryId}`, { method: "DELETE" });
    if (res.ok) {
      showToast("Cliente retirado de la lista de espera.");
      await refreshData();
    }
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f5f2] text-[#64625a]">
        Cargando panel administrativo...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f5f2] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-[#d4af37]/35 bg-white p-8 shadow-xl">
          <div className="flex flex-col items-center text-center">
            <div className="h-28 w-44 overflow-hidden rounded-2xl border border-[#d4af37]/45 bg-[#141417] shadow-md">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/grandmaster-logo.jpg"
                alt="GrandMaster Logo"
                className="h-full w-full object-cover"
              />
            </div>
            <h1 className="font-display mt-4 text-3xl font-black tracking-wider text-[#09090b]">
              GRANDMASTER · Admin
            </h1>
            <p className="mt-0.5 text-[11px] font-semibold tracking-[0.18em] text-[#9a7414] uppercase">
              Calidad · Estilo · Elegancia
            </p>
            <p className="mt-1 text-xs text-[#64625a]">
              Jhonatan Mier · Gestión de agenda y bloqueos
            </p>
          </div>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            {loginError && (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700">
                {loginError}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-[#64625a]">
                Correo del administrador / barbero
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="jhonatan@grandmaster.com"
                autoComplete="email"
                className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2.5 text-sm outline-none focus:border-[#d4af37]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64625a]">
                Contraseña
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Ingresa tu contraseña"
                autoComplete="current-password"
                className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2.5 text-sm outline-none focus:border-[#d4af37]"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-lg bg-[#d4af37] py-2.5 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868] disabled:opacity-50"
            >
              {loggingIn ? "Ingresando..." : "Ingresar al panel"}
            </button>
          </form>

          <div className="mt-5 text-center">
            <Link href="/" className="text-xs text-[#64625a] hover:text-[#9a7414]">
              ← Volver al portal de clientes
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const pendingCount = allAppointments.filter((a) => a.status === "pending_review").length;
  const confirmedCount = allAppointments.filter((a) => a.status === "confirmed").length;
  const barberCancelledCount = allAppointments.filter(
    (a) => a.status === "cancelled_by_barber"
  ).length;

  const filteredAppointments = allAppointments
    .filter((a) => {
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (searchQuery.trim().length > 0) {
        const q = searchQuery.trim().toLowerCase();
        const hit =
          a.client_name.toLowerCase().includes(q) ||
          a.client_phone.toLowerCase().includes(q) ||
          a.booking_code.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => {
      // Stable order by appointment datetime and ID so confirming never moves or hides the row
      const cmp = b.start_datetime.localeCompare(a.start_datetime);
      if (cmp !== 0) return cmp;
      return b.id - a.id;
    });

  const weekEnd = addDaysYMD(weekStart, 6);
  const pendingOrOutsideWeek = allAppointments
    .filter((a) => a.status === "pending_review" || a.status === "confirmed")
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <div className="min-h-screen bg-[#f6f5f2] pb-20 text-[#18181b] sm:pb-8">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed right-4 bottom-20 z-50 flex items-center gap-2 rounded-xl border border-[#d4af37]/50 bg-white shadow-xs px-4 py-3 text-sm text-[#9a7414] shadow-2xl sm:bottom-4">
          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          {toast}
        </div>
      )}

      {/* Admin Header */}
      <header className="sticky top-0 z-30 border-b border-[#d4af37]/20 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <GrandMasterCrest size="sm" />
            <div>
              <h1 className="font-display text-2xl font-black tracking-wider leading-none text-[#09090b]">
                GRANDMASTER · Panel Administrativo
              </h1>
              <p className="text-xs text-[#64625a]">
                Propietario: <span className="font-medium text-[#9a7414]">{user.name}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {barbers.length > 1 && (
              <select
                value={selectedBarberId}
                onChange={(e) => setSelectedBarberId(Number(e.target.value))}
                aria-label="Seleccionar barbero"
                className="rounded-lg border border-[#d4af37]/30 bg-white shadow-xs px-3 py-2 text-xs font-medium text-[#18181b] outline-none focus:border-[#d4af37]"
              >
                {barbers.map((b) => (
                  <option key={b.id} value={b.id}>
                    Agenda: {b.name}
                  </option>
                ))}
              </select>
            )}

            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-2 text-xs text-[#18181b]/85 hover:border-[#d4af37]/50 hover:text-[#9a7414]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Vista cliente
            </Link>
            <Link
              href="/qr"
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-2 text-xs text-[#18181b]/85 hover:border-[#d4af37]/50 hover:text-[#9a7414]"
            >
              <QrCode className="h-3.5 w-3.5" />
              QR
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 hover:bg-red-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </button>
          </div>
        </div>

        {/* Navigation Tabs (Desktop/Tablet only; Mobile uses fixed bottom bar) */}
        <div className="mx-auto hidden max-w-7xl gap-1 overflow-x-auto px-4 sm:flex sm:px-6">
          {(
            [
              { id: "calendar", label: "Calendario", icon: Calendar },
              { id: "blocks", label: `Bloqueos (${blocks.length})`, icon: Lock },
              {
                id: "appointments",
                label: `Citas y pagos (${allAppointments.length})`,
                icon: ClipboardList,
              },
              {
                id: "stats",
                label: "Estadísticas",
                icon: BarChart3,
              },
              {
                id: "settings",
                label: "WhatsApp y Negocio",
                icon: MessageCircle,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition ${active
                  ? "border-[#d4af37] text-[#9a7414]"
                  : "border-transparent text-[#64625a] hover:text-[#18181b]"
                  }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* TAB 1: CALENDAR */}
        {activeTab === "calendar" && (
          <div className="space-y-4">
            {/* Compact KPI Strip (Agenda only) */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-emerald-500/25 bg-white shadow-xs p-4">
                <p className="text-xs text-[#64625a]">Citas confirmadas</p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-emerald-700">
                  {confirmedCount}
                </p>
              </div>
              <div className="rounded-xl border border-amber-500/25 bg-white shadow-xs p-4">
                <p className="text-xs text-[#64625a]">Pendientes de pago</p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-amber-700">
                  {pendingCount}
                </p>
              </div>
              <div className="rounded-xl border border-rose-500/25 bg-white shadow-xs p-4">
                <p className="text-xs text-[#64625a]">Bloqueos activos</p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-rose-600">
                  {blocks.length}
                </p>
              </div>
              <div className="rounded-xl border border-purple-500/25 bg-white shadow-xs p-4">
                <p className="text-xs text-[#64625a]">Canceladas por barbero</p>
                <p className="tabular-nums mt-1 text-2xl font-bold text-purple-700">
                  {barberCancelledCount}
                </p>
              </div>
            </div>

            {/* 1-Tap Emergency Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#d4af37]/20 bg-white shadow-xs px-4 py-3">
              <div className="flex items-center gap-2 text-xs">
                <Zap className="h-4 w-4 text-[#d4af37]" />
                <span className="font-semibold text-[#18181b]">Acciones rápidas (1 toque):</span>
                <span className="hidden text-[#64625a] sm:inline">
                  Si surge un imprevisto, bloquea y cancela citas en lote con avisos listos de WhatsApp.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCashModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  + Cita en efectivo
                </button>
                <button
                  type="button"
                  onClick={openRestOfTodayBlock}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-1.5 text-xs font-medium text-rose-800 transition hover:bg-rose-500/20"
                >
                  <Clock className="h-3.5 w-3.5" />
                  Bloquear resto de hoy
                </button>
                <button
                  type="button"
                  onClick={openFullDayTodayBlock}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-1.5 text-xs font-medium text-amber-800 transition hover:bg-amber-500/20"
                >
                  <CalendarOff className="h-3.5 w-3.5" />
                  Cerrar hoy completo
                </button>
              </div>
            </div>

            {pendingOrOutsideWeek.length > 0 && (
              <div className="rounded-xl border border-[#d4af37]/30 bg-white shadow-xs p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#9a7414]">
                    Reservas activas — pendientes y confirmadas ({pendingOrOutsideWeek.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab("appointments")}
                    className="text-xs font-medium text-[#9a7414] hover:underline"
                  >
                    Ver todas en Citas y pagos →
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {pendingOrOutsideWeek.slice(0, 8).map((appt) => {
                    const apptDate = appt.start_datetime.slice(0, 10);
                    const outsideWeek = apptDate < weekStart || apptDate > weekEnd;
                    return (
                      <div
                        key={appt.id}
                        className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white shadow-xs px-3 py-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedAppt(appt)}
                          className="text-left hover:text-[#9a7414]"
                        >
                          <span className="font-semibold text-[#18181b]">{appt.client_name}</span>
                          <span className="ml-1.5 tabular-nums text-[#64625a]">
                            {formatDateTimeSpanish(appt.start_datetime)}
                          </span>
                          <span
                            className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-medium ${APPOINTMENT_STATUS_META[appt.status].badgeClass
                              }`}
                          >
                            {APPOINTMENT_STATUS_META[appt.status].shortLabel}
                          </span>
                        </button>
                        {outsideWeek && (
                          <button
                            type="button"
                            onClick={() => setWeekStart(getWeekStartMonday(apptDate))}
                            className="rounded border border-[#d4af37]/40 px-2 py-0.5 text-[10px] font-medium text-[#9a7414] hover:bg-[#d4af37]/15"
                          >
                            Ir a semana
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <AdminCalendarView
              weekStart={weekStart}
              onChangeWeekStart={setWeekStart}
              appointments={calAppointments}
              blocks={blocks}
              blockOccurrences={blockOccurrences}
              workingHours={workingHours}
              onSelectAppointment={(appt) => setSelectedAppt(appt)}
              onCreateBlock={(defaultDate) => {
                setEditingBlock(null);
                setBlockPreset(null);
                setBlockDefaultDate(defaultDate);
                setBlockModalOpen(true);
              }}
              onEditBlock={(block) => {
                setEditingBlock(block);
                setBlockPreset(null);
                setBlockDefaultDate(undefined);
                setBlockModalOpen(true);
              }}
              onDeleteBlock={handleDeleteBlock}
            />
          </div>
        )}

        {/* TAB 2: BLOCKS & AVAILABILITY */}
        {activeTab === "blocks" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Active Blocks List */}
            <section className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
                <div>
                  <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                    Bloqueos de disponibilidad
                  </h2>
                  <p className="text-xs text-[#64625a]">
                    Bloquea días completos o franjas horarias únicas o recurrentes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBlock(null);
                    setBlockPreset(null);
                    setBlockDefaultDate(formatDateYMD(new Date()));
                    setBlockModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
                >
                  <Plus className="h-4 w-4" />
                  Nuevo bloqueo
                </button>
              </div>

              {/* 1-Tap Quick Templates */}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={openRestOfTodayBlock}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-500/20"
                >
                  <Zap className="h-3.5 w-3.5" />
                  Bloquear resto de hoy
                </button>
                <button
                  type="button"
                  onClick={openFullDayTodayBlock}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-500/20"
                >
                  <CalendarOff className="h-3.5 w-3.5" />
                  Bloquear hoy completo
                </button>
                <button
                  type="button"
                  onClick={openDailyLunchPreset}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/35 bg-[#d4af37]/10 px-3 py-1.5 text-xs font-medium text-[#9a7414] hover:bg-[#d4af37]/20"
                >
                  <Coffee className="h-3.5 w-3.5" />
                  Almuerzo diario (12–2 p. m.)
                </button>
                <button
                  type="button"
                  onClick={openWeeklyDayOffPreset}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-[#f1f0ec] px-3 py-1.5 text-xs font-medium text-[#18181b]/85 hover:border-[#d4af37]/40 hover:text-[#9a7414]"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  Día libre semanal
                </button>
              </div>

              {blocks.length === 0 ? (
                <div className="mt-6 rounded-xl border border-dashed border-stone-300 p-8 text-center text-sm text-[#64625a]">
                  No tienes bloqueos activos para este barbero. Crea uno cuando necesites ausentarte.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {blocks.map((block) => (
                    <div
                      key={block.id}
                      className="rounded-xl border border-rose-500/30 bg-[#f1f0ec] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-800">
                              <Lock className="h-3 w-3" />
                              {block.block_scope === "full_day"
                                ? "Día completo"
                                : "Rango horario"}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#d4af37]/30 bg-[#d4af37]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#9a7414]">
                              {block.block_type === "recurring" && (
                                <Repeat className="h-3 w-3" />
                              )}
                              {block.block_type === "recurring" ? "Recurrente" : "Único"}
                            </span>
                          </div>

                          <p className="tabular-nums text-sm font-semibold text-[#18181b]">
                            {block.block_scope === "full_day"
                              ? block.start_datetime.slice(0, 10) ===
                                block.end_datetime.slice(0, 10)
                                ? `Fecha: ${block.start_datetime.slice(0, 10)}`
                                : `Del ${block.start_datetime.slice(0, 10)} al ${block.end_datetime.slice(0, 10)}`
                              : `${block.start_datetime.slice(0, 10)} · ${formatTime12h(
                                block.start_datetime.slice(11, 16)
                              )} – ${formatTime12h(block.end_datetime.slice(11, 16))}`}
                          </p>

                          {block.block_type === "recurring" && (
                            <p className="text-xs text-[#9a7414]">
                              {block.recurrence_pattern === "daily"
                                ? "Se repite todos los días"
                                : `Cada ${(block.recurrence_days || [])
                                  .map((d) => DAY_SHORT_ES[d])
                                  .join(", ")}`}
                              {block.recurrence_until
                                ? ` hasta ${block.recurrence_until}`
                                : " (indefinido)"}
                            </p>
                          )}

                          <p className="text-xs text-[#64625a]">
                            Motivo: {block.reason || "Sin motivo registrado"}
                          </p>
                          <p className="text-[11px] text-[#64625a]/80">
                            Registrado por {block.created_by_name} · Actualizado:{" "}
                            {new Date(block.updated_at).toLocaleString("es-CO")}
                          </p>
                          {(() => {
                            const activeAppts = allAppointments.filter(
                              (a) =>
                                (a.status === "confirmed" || a.status === "pending_review") &&
                                expandBlocksForRange(
                                  [block],
                                  a.start_datetime.slice(0, 10),
                                  a.start_datetime.slice(0, 10)
                                ).some((occ) =>
                                  rangesOverlap(
                                    a.start_datetime,
                                    a.end_datetime,
                                    occ.start_datetime,
                                    occ.end_datetime
                                  )
                                )
                            );
                            if (activeAppts.length === 0) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => setActiveTab("appointments")}
                                className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20"
                              >
                                {activeAppts.length}{" "}
                                {activeAppts.length === 1
                                  ? "cita activa coincide con este bloqueo"
                                  : "citas activas coinciden con este bloqueo"}{" "}
                                → Ver citas
                              </button>
                            );
                          })()}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBlock(block);
                              setBlockPreset(null);
                              setBlockModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-[#18181b] hover:border-[#d4af37]/50 hover:text-[#9a7414]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => setBlockPendingDelete(block)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs text-red-700 hover:bg-red-500/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Eliminar
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Weekly Working Hours & Nivel 1 Automation Settings */}
            <div className="space-y-6 lg:col-span-5">
              <WorkingHoursEditor
                workingHours={workingHours}
                onChange={handleWorkingHoursChange}
                onSave={handleSaveWorkingHours}
                saving={savingHours}
                savedMsg={hoursSavedMsg}
              />

              {/* Nivel 1 Automation Settings */}
              {settings && (
                <section className="rounded-xl border border-[#d4af37]/25 bg-white shadow-xs p-5">
                  <div className="flex items-center gap-2 border-b border-stone-200 pb-4">
                    <SlidersHorizontal className="h-5 w-5 text-[#d4af37]" />
                    <div>
                      <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                        Automatización (Nivel 1)
                      </h2>
                      <p className="text-xs text-[#64625a]">
                        Reduce trabajo manual manteniendo el control de los pagos.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-4 text-xs">
                    <div>
                      <label className="block font-medium text-[#18181b]">
                        Liberar reservas sin comprobante automáticamente
                      </label>
                      <select
                        value={settings.auto_expire_unpaid_minutes}
                        onChange={(e) =>
                          handleSettingsChange({
                            ...settings,
                            auto_expire_unpaid_minutes: Number(e.target.value),
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                      >
                        <option value={0}>Desactivado (no expiran)</option>
                        <option value={15}>15 minutos (recomendado)</option>
                        <option value={30}>30 minutos</option>
                        <option value={60}>60 minutos</option>
                      </select>
                      <p className="mt-1 text-[11px] text-[#64625a]">
                        Aplica solo a transferencias sin comprobante adjunto. Las citas con comprobante o pago en barbería no expiran.
                      </p>
                    </div>

                    <div>
                      <label className="block font-medium text-[#18181b]">
                        Antelación mínima para que el cliente reagende solo
                      </label>
                      <select
                        value={settings.reschedule_min_hours}
                        onChange={(e) =>
                          handleSettingsChange({
                            ...settings,
                            reschedule_min_hours: Number(e.target.value),
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                      >
                        <option value={0}>Sin límite (en cualquier momento)</option>
                        <option value={1}>Hasta 1 hora antes (recomendado)</option>
                        <option value={2}>Hasta 2 horas antes</option>
                        <option value={4}>Hasta 4 horas antes</option>
                      </select>
                      <p className="mt-1 text-[11px] text-[#64625a]">
                        El cliente cambia su horario desde &ldquo;Mi reserva&rdquo; conservando su pago y comprobante.
                      </p>
                    </div>

                    <div className="rounded-lg border border-stone-200 bg-[#f1f0ec] p-3">
                      <label className="flex cursor-pointer items-start justify-between gap-3">
                        <div>
                          <span className="block font-medium text-[#18181b]">
                            Confirmación automática de citas nuevas
                          </span>
                          <span className="mt-0.5 block text-[11px] text-[#64625a]">
                            {settings.auto_confirm_bookings === 1
                              ? "Activada: las citas se confirman al instante sin espera."
                              : "Desactivada (actual): Jhonatan revisa y confirma cada pago manualmente."}
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.auto_confirm_bookings === 1}
                          onChange={(e) =>
                            handleSettingsChange({
                              ...settings,
                              auto_confirm_bookings: e.target.checked ? 1 : 0,
                            })
                          }
                          className="mt-1 h-4 w-4 accent-[#d4af37]"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2">
                    {settingsSavedMsg ? (
                      <span className="text-xs text-emerald-700">{settingsSavedMsg}</span>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      disabled={savingSettings}
                      onClick={handleSaveSettings}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingSettings ? "Guardando..." : "Guardar automatización"}
                    </button>
                  </div>
                </section>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: APPOINTMENTS & PAYMENTS */}
        {activeTab === "appointments" && (
          <section className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                  Gestión de citas y pagos
                </h2>
                <p className="text-xs text-[#64625a]">
                  Aprueba pagos pendientes, cancela citas con registro histórico y notifica por WhatsApp. Ningún registro histórico se elimina.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCashModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
                >
                  <Banknote className="h-4 w-4" />
                  + Cita en efectivo
                </button>
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#64625a]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar cliente, teléfono o código..."
                    className="w-full rounded-lg border border-stone-300 bg-[#f6f5f2] py-2 pr-3 pl-9 text-xs outline-none focus:border-[#d4af37] sm:w-64"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="hidden rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37] sm:block"
                >
                  <option value="all">Todos los estados</option>
                  <option value="confirmed">Confirmadas</option>
                  <option value="pending_review">Pendientes de revisión</option>
                  <option value="rejected">Rechazadas</option>
                  <option value="cancelled_by_client">Canceladas por cliente</option>
                  <option value="cancelled_by_barber">Canceladas por barbero</option>
                </select>
              </div>
            </div>

            {/* Mobile Quick Status Filter Pills */}
            <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 sm:hidden">
              {[
                { id: "all", label: `Todas (${allAppointments.length})` },
                { id: "pending_review", label: `Pendientes (${pendingCount})` },
                { id: "confirmed", label: `Confirmadas (${confirmedCount})` },
                { id: "cancelled_by_barber", label: "Canceladas barbero" },
                { id: "cancelled_by_client", label: "Canceladas cliente" },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition ${statusFilter === pill.id
                    ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                    : "border-stone-300 bg-[#f6f5f2] text-[#64625a]"
                    }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {waitlistEntries.length > 0 && (
              <div className="mt-4 rounded-xl border border-[#d4af37]/35 bg-[#f1f0ec] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-[#d4af37]" />
                    <h3 className="text-xs font-semibold text-[#9a7414]">
                      Lista de espera activa ({waitlistEntries.length})
                    </h3>
                  </div>
                  <span className="text-[11px] text-[#64625a]">
                    Reciben aviso automático por WhatsApp si se libera un cupo ese día
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {waitlistEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white shadow-xs px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#18181b]">
                          {entry.client_name}{" "}
                          <span className="tabular-nums font-normal text-[#64625a]">
                            · {entry.client_phone}
                          </span>
                        </p>
                        <p className="text-[11px] text-[#9a7414]">
                          Busca cupo: {formatDateSpanish(entry.desired_date)}
                          {entry.preferred_time_note ? ` (${entry.preferred_time_note})` : ""}
                        </p>
                        {entry.status === "notified" && (
                          <span className="mt-0.5 inline-block text-[10px] text-emerald-700">
                            Ya notificado ✓
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleNotifyWaitlistWhatsApp(entry)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          Avisar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveWaitlistEntry(entry.id)}
                          className="rounded-lg border border-stone-300 px-2 py-1.5 text-[11px] text-[#64625a] hover:text-red-700"
                          title="Quitar de lista de espera"
                        >
                          Quitar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {blocks.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/8 px-3.5 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700">
                  <Lock className="h-3.5 w-3.5" />
                  Bloqueos activos ({blocks.length}):
                </span>
                {blocks.slice(0, 4).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setActiveTab("blocks")}
                    className="rounded-full border border-rose-400/35 bg-[#f1f0ec] px-2.5 py-0.5 text-[11px] text-rose-800 hover:border-rose-300"
                  >
                    {b.block_scope === "full_day"
                      ? `Día ${b.start_datetime.slice(0, 10)}`
                      : `${b.start_datetime.slice(0, 10)} ${formatTime12h(b.start_datetime.slice(11, 16))}–${formatTime12h(b.end_datetime.slice(11, 16))}`}
                    {b.block_type === "recurring" ? " (Recurrente)" : ""}
                  </button>
                ))}
              </div>
            )}

            {/* Mobile Touch Cards for Appointments (Phone-Friendly) */}
            <div className="mt-4 space-y-3 md:hidden">
              {filteredAppointments.map((appt) => {
                const meta = APPOINTMENT_STATUS_META[appt.status];
                const canCancel =
                  appt.status === "confirmed" || appt.status === "pending_review";
                return (
                  <div
                    key={appt.id}
                    className="rounded-xl border border-stone-200 bg-[#f1f0ec] p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="tabular-nums text-xs font-bold text-[#9a7414]">
                          {appt.booking_code}
                        </span>
                        <h3 className="text-base font-semibold text-[#18181b]">
                          {appt.client_name}
                        </h3>
                        <p className="text-xs text-[#64625a]">{appt.service_name}</p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-stone-200/80 bg-white shadow-xs p-2.5 text-xs">
                      <div>
                        <span className="block text-[10px] text-[#64625a]">Fecha y hora</span>
                        <span className="tabular-nums font-semibold text-[#9a7414]">
                          {formatDateTimeSpanish(appt.start_datetime)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#64625a]">Pago</span>
                        <span className="tabular-nums font-semibold text-[#18181b]">
                          {formatCurrencyCOP(appt.payment_amount)}
                        </span>
                        <span className="block text-[11px] text-[#64625a]">
                          {appt.payment_method}
                        </span>
                      </div>
                    </div>

                    {appt.payment_receipt_url && (
                      <button
                        type="button"
                        onClick={() => setReceiptPreviewAppt(appt)}
                        className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#d4af37]/35 bg-[#d4af37]/10 py-2 text-xs font-medium text-[#9a7414] hover:bg-[#d4af37]/20"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Ver comprobante de pago adjunto
                      </button>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {appt.status === "pending_review" && (
                        <button
                          type="button"
                          onClick={() => handleQuickConfirmPayment(appt)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white active:scale-[0.99]"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Confirmar pago
                        </button>
                      )}
                      {(appt.status === "confirmed" ||
                        appt.status === "cancelled_by_barber") && (
                          <button
                            type="button"
                            onClick={() => handleQuickWhatsApp(appt)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white active:scale-[0.99]"
                          >
                            <MessageCircle className="h-4 w-4" />
                            WhatsApp
                          </button>
                        )}
                      <a
                        href={`tel:${appt.client_phone}`}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-stone-300 bg-white shadow-xs px-3 py-2.5 text-xs text-[#18181b]"
                        aria-label="Llamar al cliente"
                      >
                        <Phone className="h-3.5 w-3.5 text-[#d4af37]" />
                      </a>
                      <button
                        type="button"
                        onClick={() => setSelectedAppt(appt)}
                        className="inline-flex flex-1 items-center justify-center rounded-lg border border-stone-300 bg-white shadow-xs px-3 py-2.5 text-xs font-medium text-[#18181b]"
                      >
                        {canCancel ? "Gestionar / Cancelar" : "Detalle"}
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredAppointments.length === 0 && (
                <div className="rounded-xl border border-stone-200 p-6 text-center text-xs text-[#64625a]">
                  No hay citas que coincidan con este filtro.
                </div>
              )}
            </div>

            {/* Desktop Table for Appointments */}
            <div className="mt-4 hidden overflow-x-auto md:block">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[#64625a]">
                    <th className="py-3 pr-3">Código</th>
                    <th className="py-3 pr-3">Cliente</th>
                    <th className="py-3 pr-3">Servicio</th>
                    <th className="py-3 pr-3">Fecha y hora</th>
                    <th className="py-3 pr-3">Pago</th>
                    <th className="py-3 pr-3">Estado</th>
                    <th className="py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/80">
                  {filteredAppointments.map((appt) => {
                    const meta = APPOINTMENT_STATUS_META[appt.status];
                    const canCancel =
                      appt.status === "confirmed" || appt.status === "pending_review";
                    return (
                      <tr key={appt.id} className="hover:bg-stone-100/80">
                        <td className="tabular-nums py-3 pr-3 font-semibold text-[#9a7414]">
                          {appt.booking_code}
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-medium text-[#18181b]">{appt.client_name}</p>
                          <p className="tabular-nums text-[11px] text-[#64625a]">
                            {appt.client_phone}
                          </p>
                        </td>
                        <td className="py-3 pr-3">{appt.service_name}</td>
                        <td className="tabular-nums py-3 pr-3 font-medium">
                          {formatDateTimeSpanish(appt.start_datetime)}
                        </td>
                        <td className="py-3 pr-3">
                          <p className="tabular-nums font-medium">
                            {formatCurrencyCOP(appt.payment_amount)}
                          </p>
                          <p className="text-[11px] text-[#64625a]">
                            {appt.payment_method}
                            {appt.payment_receipt_url && (
                              <>
                                {" · "}
                                <button
                                  type="button"
                                  onClick={() => setReceiptPreviewAppt(appt)}
                                  className="font-medium text-[#9a7414] underline hover:text-[#18181b]"
                                >
                                  Ver comprobante
                                </button>
                              </>
                            )}
                          </p>
                        </td>
                        <td className="py-3 pr-3">
                          <span
                            className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {(appt.status === "confirmed" || appt.status === "pending_review") &&
                            expandBlocksForRange(
                              blocks,
                              appt.start_datetime.slice(0, 10),
                              appt.start_datetime.slice(0, 10)
                            ).some((occ) =>
                              rangesOverlap(
                                appt.start_datetime,
                                appt.end_datetime,
                                occ.start_datetime,
                                occ.end_datetime
                              )
                            ) && (
                              <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-rose-400/45 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-800">
                                <Lock className="h-2.5 w-2.5" />
                                En horario bloqueado
                              </span>
                            )}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {appt.status === "pending_review" && (
                              <button
                                type="button"
                                onClick={() => handleQuickConfirmPayment(appt)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Confirmar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedAppt(appt)}
                              className="rounded-lg border border-stone-300 px-2.5 py-1.5 text-[11px] font-medium text-[#18181b] hover:border-[#d4af37]/50 hover:text-[#9a7414]"
                            >
                              {canCancel ? "Gestionar / Cancelar cita" : "Ver detalle"}
                            </button>
                            {(appt.status === "cancelled_by_barber" ||
                              appt.status === "confirmed") && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickWhatsApp(appt)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" />
                                  WhatsApp
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredAppointments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#64625a]">
                        No hay citas que coincidan con los filtros actuales.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 4: STATISTICS & CLIENT RETENTION REMINDERS */}
        {activeTab === "stats" && (
          <AdminStatsTab
            appointments={allAppointments}
            barberId={selectedBarberId}
            onSelectAppointment={(appt) => setSelectedAppt(appt)}
            onToast={showToast}
          />
        )}

        {/* TAB 5: WHATSAPP AUTOMÁTICO, CUENTAS Y SEGURIDAD */}
        {activeTab === "settings" && settings && (
          <AdminSettingsTab
            barberId={selectedBarberId}
            user={user}
            settings={settings}
            onSettingsChange={handleSettingsChange}
            onSavedSettings={handleSaveSettings}
            savingSettings={savingSettings}
            settingsSavedMsg={settingsSavedMsg}
            onUserUpdated={(updatedUser) => setUser(updatedUser)}
            onToast={showToast}
          />
        )}
      </main>

            {/* Bottom Fixed Mobile Navigation Bar for Barber */}
            <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[#d4af37]/25 bg-white/95 px-1 py-1.5 backdrop-blur-md sm:hidden">
              {(
                [
                  { id: "calendar", label: "Agenda", icon: Calendar, badge: 0 },
                  {
                    id: "appointments",
                    label: "Citas",
                    icon: ClipboardList,
                    badge: pendingCount,
                  },
                  { id: "blocks", label: "Bloqueos", icon: Lock, badge: 0 },
                  { id: "stats", label: "Estadísticas", icon: BarChart3, badge: 0 },
                  { id: "settings", label: "Negocio", icon: MessageCircle, badge: 0 },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`relative flex flex-col items-center justify-center rounded-lg py-1.5 text-[10px] font-medium transition ${
                      active ? "text-[#9a7414]" : "text-[#64625a]"
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? "text-[#d4af37]" : ""}`} />
                    <span className="mt-0.5">{item.label}</span>
                    {item.badge > 0 && (
                      <span className="absolute top-0.5 right-3 rounded-full bg-amber-500 px-1.5 text-[9px] font-bold text-[#0a0a0b]">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

      {/* Modals */}
      <BlockFormModal
        open={blockModalOpen}
        onClose={() => {
          setBlockModalOpen(false);
          setEditingBlock(null);
          setBlockPreset(null);
        }}
        onSaved={() => {
          showToast(
            editingBlock
              ? "Bloqueo actualizado correctamente."
              : "Bloqueo creado y aplicado a la disponibilidad."
          );
          notifyScheduleChanged();
          refreshData();
        }}
        barbers={barbers}
        defaultBarberId={selectedBarberId}
        editingBlock={editingBlock}
        defaultDate={blockDefaultDate}
        preset={blockPreset}
      />

      <AppointmentDetailModal
        appointment={selectedAppt}
        onClose={() => setSelectedAppt(null)}
        onOpenReceipt={(appt) => setReceiptPreviewAppt(appt)}
        onUpdated={() => {
          notifyScheduleChanged();
          refreshData();
        }}
      />

      <ReceiptPreviewModal
        appointment={receiptPreviewAppt}
        onClose={() => setReceiptPreviewAppt(null)}
        onConfirmPayment={async (appt) => {
          await handleQuickConfirmPayment(appt);
        }}
      />

      <CashBookingModal
        open={cashModalOpen}
        onClose={() => setCashModalOpen(false)}
        barberId={selectedBarberId}
        barbers={barbers}
        onCreated={(appt) => {
          showToast(`Cita en efectivo ${appt.booking_code} confirmada.`);
          notifyScheduleChanged();
          refreshData();
        }}
      />

      {/* Delete Block Confirmation Dialog (from Blocks Tab) */}
      {blockPendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-red-500/35 bg-white shadow-xs p-6 shadow-2xl">
            <h3 className="font-display text-2xl font-semibold text-[#18181b]">
              Confirmar eliminación de bloqueo
            </h3>
            <p className="mt-2 text-sm text-[#64625a]">
              ¿Deseas eliminar este bloqueo? El horario quedará inmediatamente habilitado para que los clientes puedan agendar citas.
            </p>
            <div className="mt-3 rounded-lg border border-stone-200 bg-[#f6f5f2] p-3 text-xs text-[#18181b]">
              <p className="font-semibold text-[#9a7414]">
                {blockPendingDelete.start_datetime} – {blockPendingDelete.end_datetime}
              </p>
              <p className="mt-1 text-[#64625a]">
                {blockPendingDelete.reason || "Sin motivo registrado"}
              </p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockPendingDelete(null)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-xs text-[#18181b] hover:bg-stone-200/60"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleDeleteBlock(blockPendingDelete)}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500"
              >
                Sí, eliminar bloqueo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
