"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { GrandMasterCrest } from "./GrandMasterLogo";
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Lock,
  QrCode,
  RefreshCw,
  Scissors,
  Search,
  ShieldCheck,
  Upload,
  User as UserIcon,
  X,
} from "lucide-react";
import type {
  Appointment,
  ExpandedBlockOccurrence,
  PublicClientNotice,
  PublicPaymentAccounts,
  Service,
  TimeSlot,
  User,
  WorkingHour,
} from "@/lib/types";
import {
  addDaysYMD,
  DAY_SHORT_ES,
  formatDateSpanish,
  formatDateTimeSpanish,
  formatDateYMD,
  formatTime12h,
  formatWorkingHoursSummary,
  parseYMD,
} from "@/lib/datetime";
import { APPOINTMENT_STATUS_META, formatCurrencyCOP } from "@/lib/status";
import { notifyScheduleChanged, subscribeScheduleChanged } from "@/lib/sync";

interface AvailabilityResponse {
  date: string;
  isWorkingDay: boolean;
  isFullDayBlocked: boolean;
  fullDayBlockReason: string | null;
  workingHours: { start_time: string; end_time: string } | null;
  blocks: ExpandedBlockOccurrence[];
  slots: TimeSlot[];
}

interface DaySummary {
  date: string;
  isWorkingDay: boolean;
  isFullDayBlocked: boolean;
  fullDayBlockReason: string | null;
  partialBlocksCount: number;
  bookedCount: number;
  availableCount: number;
}

const DEFAULT_PAYMENT_ACCOUNTS: PublicPaymentAccounts = {
  nequi_account: "300 123 4567",
  bancolombia_account: "Ahorros · 000-123456-78",
  daviplata_account: "",
  account_holder_name: "Jhonatan Mier",
};

function buildPaymentOptions(accounts: PublicPaymentAccounts, vipEnabled = false) {
  const options: Array<{
    id: string;
    label: string;
    account: string;
    holder: string;
    requiresReceipt: boolean;
  }> = [];

  if (accounts.nequi_account.trim()) {
    options.push({
      id: "Nequi",
      label: "Nequi",
      account: accounts.nequi_account.trim(),
      holder: accounts.account_holder_name || "Jhonatan Mier",
      requiresReceipt: true,
    });
  }
  if (accounts.bancolombia_account.trim()) {
    options.push({
      id: "Bancolombia",
      label: "Bancolombia",
      account: accounts.bancolombia_account.trim(),
      holder: accounts.account_holder_name || "Jhonatan Mier",
      requiresReceipt: true,
    });
  }
  if (accounts.daviplata_account.trim()) {
    options.push({
      id: "Daviplata",
      label: "Daviplata",
      account: accounts.daviplata_account.trim(),
      holder: accounts.account_holder_name || "Jhonatan Mier",
      requiresReceipt: true,
    });
  }

  if (vipEnabled) {
    options.push({
      id: "Efectivo en barbería",
      label: "Pagar en barbería (VIP / al finalizar)",
      account: "Efectivo o transferencia al terminar tu corte",
      holder: accounts.account_holder_name || "Jhonatan Mier",
      requiresReceipt: false,
    });
  }

  if (options.length === 0) {
    options.push({
      id: "Nequi",
      label: "Nequi",
      account: DEFAULT_PAYMENT_ACCOUNTS.nequi_account,
      holder: accounts.account_holder_name || "Jhonatan Mier",
      requiresReceipt: true,
    });
  }

  return options;
}

export default function ClientBookingPortal() {
  const [activeMode, setActiveMode] = useState<"book" | "lookup">("book");
  const [barbers, setBarbers] = useState<User[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [workingHours, setWorkingHours] = useState<WorkingHour[]>([]);
  const [paymentAccounts, setPaymentAccounts] =
    useState<PublicPaymentAccounts>(DEFAULT_PAYMENT_ACCOUNTS);

  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  const [selectedBarberId, setSelectedBarberId] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(() => formatDateYMD(new Date()));
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [daySummaries, setDaySummaries] = useState<Record<string, DaySummary>>({});
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);

  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("Nequi");
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [receiptName, setReceiptName] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedAppt, setConfirmedAppt] = useState<Appointment | null>(null);

  const [lookupCode, setLookupCode] = useState("");
  const [lookupResult, setLookupResult] = useState<Appointment | null>(null);
  const [myRecentAppointments, setMyRecentAppointments] = useState<Appointment[]>([]);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelPhone, setCancelPhone] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null);

  // Self-reschedule state (Nivel 1)
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState<string>(() => formatDateYMD(new Date()));
  const [rescheduleSlots, setRescheduleSlots] = useState<TimeSlot[]>([]);
  const [rescheduleLoadingSlots, setRescheduleLoadingSlots] = useState(false);
  const [rescheduleSelectedSlot, setRescheduleSelectedSlot] = useState<TimeSlot | null>(null);
  const [reschedulePhone, setReschedulePhone] = useState("");
  const [rescheduleSubmitting, setRescheduleSubmitting] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  // Automatic Daily Waitlist state
  const [showWaitlistForm, setShowWaitlistForm] = useState(false);
  const [waitlistName, setWaitlistName] = useState("");
  const [waitlistPhone, setWaitlistPhone] = useState("");
  const [waitlistNote, setWaitlistNote] = useState("");
  const [waitlistSubmitting, setWaitlistSubmitting] = useState(false);
  const [waitlistSuccessMsg, setWaitlistSuccessMsg] = useState<string | null>(null);
  const [waitlistErrorMsg, setWaitlistErrorMsg] = useState<string | null>(null);
  const [showPunctualityModal, setShowPunctualityModal] = useState(false);
  const [clientNotice, setClientNotice] = useState<PublicClientNotice | null>(null);
  const [showClientNoticeModal, setShowClientNoticeModal] = useState(false);
  const [vipCode, setVipCode] = useState<string | null>(null);
  const [vipValid, setVipValid] = useState(false);

  // Post-haircut VIP payment choice inside "Mi reserva"
  const [vipPayMethod, setVipPayMethod] = useState<string>("Efectivo en barbería");
  const [vipPayPhone, setVipPayPhone] = useState<string>("");
  const [vipPayReceiptUrl, setVipPayReceiptUrl] = useState<string | null>(null);
  const [vipPayReceiptName, setVipPayReceiptName] = useState<string | null>(null);
  const [vipPayUploading, setVipPayUploading] = useState(false);
  const [vipPaySubmitting, setVipPaySubmitting] = useState(false);
  const [vipPayFeedback, setVipPayFeedback] = useState<string | null>(null);
  const [vipPayError, setVipPayError] = useState<string | null>(null);

  const quickDates = useMemo(() => {
    const today = formatDateYMD(new Date());
    return Array.from({ length: 14 }, (_, idx) => addDaysYMD(today, idx));
  }, []);

  const loadInitialMeta = useCallback(async () => {
    try {
      const urlVip =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("vip")?.trim() || ""
          : "";
      if (urlVip) setVipCode(urlVip);
      const apiUrl = urlVip
        ? `/api/availability?vip=${encodeURIComponent(urlVip)}`
        : "/api/availability";
      const res = await fetch(apiUrl, { cache: "no-store" });
      const data = (await res.json()) as {
        barbers: User[];
        services: Service[];
        workingHours: WorkingHour[];
        paymentAccounts?: PublicPaymentAccounts;
        clientNotice?: PublicClientNotice;
        vipValid?: boolean;
      };
      setBarbers(data.barbers || []);
      setServices(data.services || []);
      setWorkingHours(data.workingHours || []);
      if (data.paymentAccounts) {
        setPaymentAccounts(data.paymentAccounts);
      }
      if (typeof data.vipValid === "boolean") {
        setVipValid(data.vipValid);
      }
      if (data.clientNotice) {
        setClientNotice(data.clientNotice);
        if (data.clientNotice.enabled && data.clientNotice.body.trim()) {
          try {
            const sig = `${data.clientNotice.title}|${data.clientNotice.body}`;
            const dismissedSig = window.sessionStorage.getItem("gm_dismissed_notice");
            if (dismissedSig !== sig) {
              setShowClientNoticeModal(true);
            }
          } catch {
            setShowClientNoticeModal(true);
          }
        }
      }
      setSelectedBarberId((prev) => prev ?? data.barbers?.[0]?.id ?? null);
      setSelectedServiceId((prev) => {
        if (prev && (data.services || []).some((s) => s.id === prev)) return prev;
        return data.services?.[0]?.id ?? null;
      });
    } catch {
      setErrorMsg("No pudimos cargar los servicios. Recarga la página.");
    }
  }, []);

  useEffect(() => {
    loadInitialMeta();
  }, [loadInitialMeta]);

  const loadRangeSummary = useCallback(async () => {
    if (!selectedBarberId || !selectedServiceId || quickDates.length === 0) return;
    try {
      const qs = new URLSearchParams({
        barberId: String(selectedBarberId),
        serviceId: String(selectedServiceId),
        startDate: quickDates[0],
        endDate: quickDates[quickDates.length - 1],
      });
      const res = await fetch(`/api/availability?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { days?: DaySummary[] };
      const map: Record<string, DaySummary> = {};
      for (const d of data.days || []) {
        map[d.date] = d;
      }
      setDaySummaries(map);
    } catch {
      // ignore non-blocking range summary error
    }
  }, [selectedBarberId, selectedServiceId, quickDates]);

  const loadAvailability = useCallback(
    async (silent = false) => {
      if (!selectedBarberId || !selectedServiceId || !selectedDate) return;
      if (!silent) {
        setLoadingSlots(true);
        setSelectedSlot(null);
      }
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({
          barberId: String(selectedBarberId),
          serviceId: String(selectedServiceId),
          date: selectedDate,
        });
        const res = await fetch(`/api/availability?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as AvailabilityResponse & { error?: string };
        if (!res.ok) {
          setErrorMsg(data.error || "Error consultando disponibilidad");
          setAvailability(null);
        } else {
          setAvailability(data);
          // Clear selectedSlot if it just became unavailable in a live refresh
          setSelectedSlot((prev) => {
            if (!prev) return null;
            const stillFree = data.slots.some(
              (s) => s.start_datetime === prev.start_datetime && s.available
            );
            return stillFree ? prev : null;
          });
        }
      } catch {
        setErrorMsg("Error de conexión al consultar los horarios disponibles.");
      } finally {
        if (!silent) setLoadingSlots(false);
      }
    },
    [selectedBarberId, selectedServiceId, selectedDate]
  );

  useEffect(() => {
    loadAvailability(false);
    loadRangeSummary();
  }, [loadAvailability, loadRangeSummary]);

  const saveBookingToLocal = useCallback((appt: Appointment) => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem("gm_active_booking_code", appt.booking_code);
      window.localStorage.setItem("gm_cached_appointment", JSON.stringify(appt));
      const rawList = window.localStorage.getItem("gm_my_booking_codes");
      const codes: string[] = rawList ? JSON.parse(rawList) : [];
      const nextCodes = [
        appt.booking_code,
        ...codes.filter((c) => c !== appt.booking_code),
      ].slice(0, 10);
      window.localStorage.setItem("gm_my_booking_codes", JSON.stringify(nextCodes));
    } catch {
      // ignore storage errors
    }
  }, []);

  // Restore & live-refresh client's active booking so its status stays visible and never disappears on reload
  const refreshTrackedBookings = useCallback(async () => {
    if (typeof window === "undefined") return;
    const codeToRefresh =
      lookupResult?.booking_code ||
      confirmedAppt?.booking_code ||
      window.localStorage.getItem("gm_active_booking_code");

    const rawList = window.localStorage.getItem("gm_my_booking_codes");
    const savedCodes: string[] = rawList ? JSON.parse(rawList) : [];
    const allCodes = Array.from(
      new Set([codeToRefresh, ...savedCodes].filter(Boolean) as string[])
    );

    if (allCodes.length === 0) return;

    try {
      const fetched = await Promise.all(
        allCodes.map(async (code) => {
          const res = await fetch(
            `/api/appointments?bookingCode=${encodeURIComponent(code)}`,
            { cache: "no-store" }
          );
          if (!res.ok) return null;
          const data = (await res.json()) as { appointment?: Appointment };
          return data.appointment || null;
        })
      );
      const valid = fetched.filter(Boolean) as Appointment[];
      if (valid.length > 0) {
        setMyRecentAppointments(valid);
        const primary =
          valid.find((a) => a.booking_code === codeToRefresh) || valid[0];
        setLookupResult(primary);
        setLookupCode((prev) => prev || primary.booking_code);
        setConfirmedAppt((prev) =>
          prev && prev.booking_code === primary.booking_code ? primary : prev
        );
        window.localStorage.setItem(
          "gm_cached_appointment",
          JSON.stringify(primary)
        );
      }
    } catch {
      // ignore non-blocking refresh error
    }
  }, [confirmedAppt?.booking_code, lookupResult?.booking_code]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const savedMode = window.localStorage.getItem("gm_client_active_mode");
      if (savedMode === "lookup" || savedMode === "book") {
        setActiveMode(savedMode);
      }
      const cachedJson = window.localStorage.getItem("gm_cached_appointment");
      if (cachedJson) {
        const cachedAppt = JSON.parse(cachedJson) as Appointment;
        if (cachedAppt?.booking_code) {
          setLookupCode(cachedAppt.booking_code);
          setLookupResult(cachedAppt);
        }
      }
    } catch {
      // ignore
    }
    refreshTrackedBookings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live sync whenever admin adds/edits blocks or cancels/confirms appointments
  useEffect(() => {
    return subscribeScheduleChanged(() => {
      loadInitialMeta();
      loadAvailability(true);
      loadRangeSummary();
      refreshTrackedBookings();
    });
  }, [loadInitialMeta, loadAvailability, loadRangeSummary, refreshTrackedBookings]);

  const paymentOptions = useMemo(
    () => buildPaymentOptions(paymentAccounts, vipValid),
    [paymentAccounts, vipValid]
  );
  const selectedService = services.find((s) => s.id === selectedServiceId) || null;
  const selectedBarber = barbers.find((b) => b.id === selectedBarberId) || barbers[0] || null;
  const selectedPaymentOption =
    paymentOptions.find((p) => p.id === paymentMethod) || paymentOptions[0];
  const missingRequiredReceipt = Boolean(
    selectedPaymentOption?.requiresReceipt && !receiptUrl
  );
  const isValidColombianPhone = /^3\d{9}$/.test(clientPhone);

  async function compressImageIfNeeded(file: File): Promise<{
    blob: Blob;
    dataUrl: string | null;
    name: string;
  }> {
    const isPdf =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf) {
      return { blob: file, dataUrl: null, name: file.name };
    }

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve({ blob: file, dataUrl: null, name: file.name });
      reader.onload = () => {
        const resultStr = typeof reader.result === "string" ? reader.result : null;
        if (!resultStr) {
          resolve({ blob: file, dataUrl: null, name: file.name });
          return;
        }
        const img = new Image();
        img.onerror = () =>
          resolve({ blob: file, dataUrl: resultStr, name: file.name });
        img.onload = () => {
          try {
            const maxDim = 1280;
            let w = img.width;
            let h = img.height;
            if (w > maxDim || h > maxDim) {
              if (w > h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve({ blob: file, dataUrl: resultStr, name: file.name });
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.82);
            canvas.toBlob(
              (blob) => {
                const safeName = file.name.replace(/\.[^.]+$/, "") + ".jpg";
                resolve({
                  blob: blob || file,
                  dataUrl: compressedDataUrl,
                  name: safeName,
                });
              },
              "image/jpeg",
              0.82
            );
          } catch {
            resolve({ blob: file, dataUrl: resultStr, name: file.name });
          }
        };
        img.src = resultStr;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleReceiptFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingReceipt(true);
    setErrorMsg(null);
    try {
      const prepared = await compressImageIfNeeded(file);
      const fd = new FormData();
      fd.append("file", prepared.blob, prepared.name);
      const res = await fetch("/api/uploads/receipt", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        fileName?: string;
        error?: string;
      };
      if (res.ok && data.url) {
        setReceiptUrl(data.url);
        setReceiptName(data.fileName || file.name);
      } else if (prepared.dataUrl) {
        // Resilient fallback: use compressed data URL directly so image upload never blocks the client
        setReceiptUrl(prepared.dataUrl);
        setReceiptName(file.name);
      } else {
        setErrorMsg(data.error || "No se pudo subir el comprobante.");
      }
    } catch {
      setErrorMsg("Error de conexión al subir el comprobante.");
    } finally {
      setUploadingReceipt(false);
      e.target.value = "";
    }
  }

  async function handleCopyAccount() {
    await navigator.clipboard.writeText(selectedPaymentOption.account);
    setCopiedAccount(true);
    setTimeout(() => setCopiedAccount(false), 1800);
  }

  function handleSubmitBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBarberId || !selectedServiceId || !selectedSlot) {
      setErrorMsg("Selecciona servicio, fecha y horario antes de reservar.");
      return;
    }
    if (!/^3\d{9}$/.test(clientPhone)) {
      setErrorMsg(
        "Ingresa un número celular colombiano válido de 10 dígitos que empiece por 3 (ej. 3114567890)."
      );
      return;
    }
    if (selectedPaymentOption.requiresReceipt && !receiptUrl) {
      setErrorMsg(
        `Debes subir el comprobante de pago de ${selectedPaymentOption.label} para poder agendar.`
      );
      return;
    }
    setErrorMsg(null);
    setShowPunctualityModal(true);
  }

  async function executeConfirmedBooking() {
    if (!selectedBarberId || !selectedServiceId || !selectedSlot) return;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: selectedBarberId,
          serviceId: selectedServiceId,
          clientName,
          clientPhone,
          startDatetime: selectedSlot.start_datetime,
          paymentMethod: selectedPaymentOption.id,
          paymentReceiptUrl: receiptUrl,
          paymentReceiptName: receiptName,
          vipCode: vipValid ? vipCode : null,
        }),
      });
      const data = (await res.json()) as { appointment?: Appointment; error?: string };
      setShowPunctualityModal(false);
      if (!res.ok || !data.appointment) {
        setErrorMsg(data.error || "No se pudo completar la reserva.");
        await loadAvailability(false);
        await loadRangeSummary();
      } else {
        setConfirmedAppt(data.appointment);
        setLookupCode(data.appointment.booking_code);
        setLookupResult(data.appointment);
        saveBookingToLocal(data.appointment);
        setClientName("");
        setClientPhone("");
        setReceiptUrl(null);
        setReceiptName(null);
        notifyScheduleChanged();
        await loadAvailability(true);
        await loadRangeSummary();
        await refreshTrackedBookings();
      }
    } catch {
      setShowPunctualityModal(false);
      setErrorMsg("Error de red al guardar tu cita. Intenta de nuevo.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLookupBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!lookupCode.trim()) return;
    setLookupLoading(true);
    setLookupError(null);
    setLookupResult(null);
    setCancelFeedback(null);
    try {
      const res = await fetch(
        `/api/appointments?bookingCode=${encodeURIComponent(lookupCode.trim())}`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as { appointment?: Appointment; error?: string };
      if (!res.ok || !data.appointment) {
        setLookupError(data.error || "No encontramos una reserva con ese código.");
      } else {
        setLookupResult(data.appointment);
        saveBookingToLocal(data.appointment);
        await refreshTrackedBookings();
      }
    } catch {
      setLookupError("Error de conexión al buscar tu reserva.");
    } finally {
      setLookupLoading(false);
    }
  }

  const loadRescheduleAvailability = useCallback(
    async (barberId: number, serviceId: number, dateYmd: string) => {
      setRescheduleLoadingSlots(true);
      setRescheduleSelectedSlot(null);
      setRescheduleError(null);
      try {
        const qs = new URLSearchParams({
          barberId: String(barberId),
          serviceId: String(serviceId),
          date: dateYmd,
        });
        const res = await fetch(`/api/availability?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as AvailabilityResponse & { error?: string };
        if (!res.ok) {
          setRescheduleError(data.error || "No pudimos cargar los horarios disponibles.");
          setRescheduleSlots([]);
        } else {
          setRescheduleSlots(data.slots || []);
        }
      } catch {
        setRescheduleError("Error de conexión consultando horarios.");
        setRescheduleSlots([]);
      } finally {
        setRescheduleLoadingSlots(false);
      }
    },
    []
  );

  function openRescheduleModal(appt: Appointment) {
    const today = formatDateYMD(new Date());
    const apptDate = appt.start_datetime.slice(0, 10);
    const initialDate = apptDate >= today ? apptDate : today;
    setRescheduleDate(initialDate);
    setReschedulePhone("");
    setRescheduleError(null);
    setRescheduleSelectedSlot(null);
    setShowRescheduleModal(true);
    loadRescheduleAvailability(appt.barber_id, appt.service_id, initialDate);
  }

  async function handleClientReschedule() {
    if (!lookupResult || !rescheduleSelectedSlot) return;
    setRescheduleSubmitting(true);
    setRescheduleError(null);
    try {
      const res = await fetch("/api/appointments/client-reschedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: lookupResult.booking_code,
          clientPhone: reschedulePhone,
          newStartDatetime: rescheduleSelectedSlot.start_datetime,
        }),
      });
      const data = (await res.json()) as { appointment?: Appointment; error?: string };
      if (!res.ok || !data.appointment) {
        setRescheduleError(data.error || "No fue posible reagendar la cita.");
        await loadRescheduleAvailability(
          lookupResult.barber_id,
          lookupResult.service_id,
          rescheduleDate
        );
      } else {
        setLookupResult(data.appointment);
        saveBookingToLocal(data.appointment);
        setShowRescheduleModal(false);
        setReschedulePhone("");
        setRescheduleSelectedSlot(null);
        setCancelFeedback(
          `Tu cita fue reagendada para ${formatDateTimeSpanish(data.appointment.start_datetime)}. Tu pago y comprobante se conservan intactos.`
        );
        notifyScheduleChanged();
        await loadAvailability(true);
        await loadRangeSummary();
      }
    } catch {
      setRescheduleError("Error de conexión al reagendar la cita.");
    } finally {
      setRescheduleSubmitting(false);
    }
  }

  async function handleClientCancel() {
    if (!lookupResult) return;
    setCancelLoading(true);
    setLookupError(null);
    try {
      const res = await fetch("/api/appointments/client-cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: lookupResult.booking_code,
          clientPhone: cancelPhone,
          reason: cancelReason,
        }),
      });
      const data = (await res.json()) as {
        appointment?: Appointment;
        slotFreed?: boolean;
        error?: string;
      };
      if (!res.ok || !data.appointment) {
        setLookupError(data.error || "No fue posible cancelar la cita.");
      } else {
        setLookupResult(data.appointment);
        saveBookingToLocal(data.appointment);
        setShowCancelModal(false);
        setCancelPhone("");
        setCancelReason("");
        setCancelFeedback(
          data.slotFreed
            ? "Tu cita fue cancelada y el horario quedó nuevamente disponible."
            : "Tu cita fue cancelada y conservada en el historial."
        );
        notifyScheduleChanged();
        await loadAvailability(true);
        await loadRangeSummary();
      }
    } catch {
      setLookupError("Error de conexión al cancelar la cita.");
    } finally {
      setCancelLoading(false);
    }
  }

  async function handleJoinWaitlist(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBarberId || !selectedServiceId) return;
    setWaitlistSubmitting(true);
    setWaitlistErrorMsg(null);
    setWaitlistSuccessMsg(null);
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: selectedBarberId,
          serviceId: selectedServiceId,
          desiredDate: selectedDate,
          clientName: waitlistName,
          clientPhone: waitlistPhone,
          preferredTimeNote: waitlistNote,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setWaitlistErrorMsg(data.error || "No pudimos registrarte en la lista de espera.");
      } else {
        setWaitlistSuccessMsg(
          `¡Listo! Quedaste anotado para el ${formatDateSpanish(selectedDate)}. Apenas se libere un cupo ese día te avisaremos por WhatsApp.`
        );
        setWaitlistName("");
        setWaitlistPhone("");
        setWaitlistNote("");
        setShowWaitlistForm(false);
        notifyScheduleChanged();
      }
    } catch {
      setWaitlistErrorMsg("Error de conexión al anotarte en la lista de espera.");
    } finally {
      setWaitlistSubmitting(false);
    }
  }

  async function handleVipPayReceiptChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVipPayUploading(true);
    setVipPayError(null);
    try {
      const prepared = await compressImageIfNeeded(file);
      const fd = new FormData();
      fd.append("file", prepared.blob, prepared.name);
      const res = await fetch("/api/uploads/receipt", { method: "POST", body: fd });
      const data = (await res.json()) as { url?: string; fileName?: string; error?: string };
      if (res.ok && data.url) {
        setVipPayReceiptUrl(data.url);
        setVipPayReceiptName(data.fileName || file.name);
      } else {
        setVipPayError(data.error || "No se pudo subir el comprobante.");
      }
    } catch {
      setVipPayError("Error de conexión al subir el comprobante.");
    } finally {
      setVipPayUploading(false);
      e.target.value = "";
    }
  }

  async function handleSubmitVipPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!lookupResult) return;
    setVipPaySubmitting(true);
    setVipPayError(null);
    setVipPayFeedback(null);
    try {
      const res = await fetch("/api/appointments/client-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: lookupResult.booking_code,
          clientPhone: vipPayPhone,
          paymentMethod: vipPayMethod,
          paymentReceiptUrl: vipPayMethod === "Efectivo en barbería" ? null : vipPayReceiptUrl,
          paymentReceiptName: vipPayMethod === "Efectivo en barbería" ? null : vipPayReceiptName,
        }),
      });
      const data = (await res.json()) as { appointment?: Appointment; error?: string };
      if (!res.ok || !data.appointment) {
        setVipPayError(data.error || "No pudimos registrar tu forma de pago.");
      } else {
        setLookupResult(data.appointment);
        saveBookingToLocal(data.appointment);
        setVipPayFeedback(
          vipPayMethod === "Efectivo en barbería"
            ? "¡Listo! Quedó registrado que pagarás en efectivo directo al barbero."
            : `¡Listo! Comprobante de ${vipPayMethod} enviado al barbero.`
        );
        setVipPayReceiptUrl(null);
        setVipPayReceiptName(null);
        notifyScheduleChanged();
      }
    } catch {
      setVipPayError("Error de conexión al registrar tu pago.");
    } finally {
      setVipPaySubmitting(false);
    }
  }

  const availableCount = availability?.slots.filter((s) => s.available).length ?? 0;
  const bookedCount = availability?.slots.filter((s) => s.reason === "booked").length ?? 0;
  const blockedCount = availability?.slots.filter((s) => s.reason === "blocked").length ?? 0;
  const isPdfReceipt = receiptUrl?.toLowerCase().endsWith(".pdf");

  return (
    <div className="min-h-screen bg-[#f6f5f2] text-[#18181b]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-[#d4af37]/20 bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-3 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <GrandMasterCrest size="sm" />
            <div className="min-w-0">
              <span className="font-display block truncate text-xl font-black tracking-wider leading-none whitespace-nowrap text-[#09090b] sm:text-2xl">
                GRANDMASTER
              </span>
              <span className="hidden text-[11px] tracking-wider text-[#9a7414] sm:block">
                CALIDAD · ESTILO · ELEGANCIA
              </span>
            </div>
          </div>

          <nav className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                setActiveMode("book");
                setConfirmedAppt(null);
                try {
                  window.localStorage.setItem("gm_client_active_mode", "book");
                } catch {
                  // ignore
                }
              }}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition sm:px-3 sm:py-2 sm:text-sm ${
                activeMode === "book"
                  ? "bg-[#d4af37] text-[#0a0a0b]"
                  : "text-[#18181b]/80 hover:bg-[#e6e4dc]"
              }`}
            >
              Agendar cita
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveMode("lookup");
                try {
                  window.localStorage.setItem("gm_client_active_mode", "lookup");
                } catch {
                  // ignore
                }
                refreshTrackedBookings();
              }}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition sm:px-3 sm:py-2 sm:text-sm ${
                activeMode === "lookup"
                  ? "bg-[#d4af37] text-[#0a0a0b]"
                  : "text-[#18181b]/80 hover:bg-[#e6e4dc]"
              }`}
            >
              Mi reserva
            </button>
            <Link
              href="/qr"
              className="hidden items-center gap-1.5 rounded-lg border border-[#d4af37]/30 px-3 py-2 text-sm text-[#9a7414] transition hover:bg-[#e6e4dc] sm:inline-flex"
            >
              <QrCode className="h-4 w-4" />
              QR
            </Link>
            <Link
              href="/admin"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white shadow-xs px-2.5 py-1.5 text-xs whitespace-nowrap text-[#18181b]/90 transition hover:border-[#d4af37]/50 hover:text-[#9a7414] sm:gap-1.5 sm:px-3 sm:py-2 sm:text-sm"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#d4af37] sm:h-4 sm:w-4" />
              <span className="hidden sm:inline">Panel barbero</span>
              <span className="sm:hidden">Admin</span>
            </Link>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 pt-6 pb-28 sm:px-6 sm:py-8 lg:py-10">
        {activeMode === "lookup" ? (
          <section className="mx-auto max-w-xl">
            <div className="mb-6">
              <h1 className="font-display text-4xl font-semibold text-[#18181b]">
                Consulta, reagenda o cancela tu cita
              </h1>
              <p className="mt-2 text-sm text-[#64625a]">
                Ingresa el código de tu reserva (por ejemplo, <span className="text-[#9a7414]">GM-1001</span>) para ver su estado, cambiar el horario o liberar el turno.
              </p>
            </div>

            <form
              onSubmit={handleLookupBooking}
              className="rounded-xl border border-[#d4af37]/25 bg-white shadow-xs p-5"
            >
              <label className="block text-sm font-medium text-[#18181b]">
                Código de reserva
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={lookupCode}
                  onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
                  placeholder="Ej. GM-1001"
                  className="w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-4 py-2.5 text-sm text-[#18181b] uppercase outline-none focus:border-[#d4af37]"
                />
                <button
                  type="submit"
                  disabled={lookupLoading}
                  className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#d4af37] px-5 py-2.5 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868] disabled:opacity-50"
                >
                  <Search className="h-4 w-4" />
                  Buscar
                </button>
              </div>
              {lookupError && (
                <p className="mt-3 flex items-center gap-2 text-sm text-red-600">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {lookupError}
                </p>
              )}
              {cancelFeedback && (
                <p className="mt-3 flex items-center gap-2 text-sm text-emerald-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {cancelFeedback}
                </p>
              )}
            </form>

            {myRecentAppointments.length > 1 && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-xs text-[#64625a]">Tus reservas en este dispositivo:</span>
                {myRecentAppointments.map((a) => {
                  const selected = lookupResult?.booking_code === a.booking_code;
                  return (
                    <button
                      key={a.booking_code}
                      type="button"
                      onClick={() => {
                        setLookupCode(a.booking_code);
                        setLookupResult(a);
                        saveBookingToLocal(a);
                      }}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                        selected
                          ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                          : "border-stone-300 bg-white shadow-xs text-[#18181b] hover:border-[#d4af37]/50"
                      }`}
                    >
                      {a.booking_code} · {APPOINTMENT_STATUS_META[a.status].shortLabel}
                    </button>
                  );
                })}
              </div>
            )}

            {lookupResult && (
              <div className="mt-6 rounded-xl border border-[#d4af37]/25 bg-white shadow-xs p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4">
                  <div>
                    <p className="text-xs text-[#64625a]">Código {lookupResult.booking_code}</p>
                    <h2 className="mt-1 text-xl font-semibold text-[#18181b]">
                      {lookupResult.service_name}
                    </h2>
                    <p className="text-sm text-[#64625a]">
                      Barbero: {lookupResult.barber_name}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-medium ${
                      APPOINTMENT_STATUS_META[lookupResult.status].badgeClass
                    }`}
                  >
                    {APPOINTMENT_STATUS_META[lookupResult.status].label}
                  </span>
                </div>

                <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-[#64625a]">Cliente</dt>
                    <dd className="font-medium text-[#18181b]">{lookupResult.client_name}</dd>
                  </div>
                  <div>
                    <dt className="text-[#64625a]">Fecha y hora</dt>
                    <dd className="tabular-nums font-medium text-[#9a7414]">
                      {formatDateTimeSpanish(lookupResult.start_datetime)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64625a]">Valor</dt>
                    <dd className="tabular-nums font-medium">
                      {formatCurrencyCOP(lookupResult.payment_amount)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64625a]">Pago</dt>
                    <dd className="font-medium">{lookupResult.payment_method}</dd>
                  </div>
                </dl>

                {lookupResult.reschedule_count > 0 && (
                  <p className="mt-3 text-xs text-[#9a7414]">
                    Esta cita ya utilizó su única reprogramación permitida.
                  </p>
                )}

                {(lookupResult.status === "confirmed" ||
                  lookupResult.status === "pending_review") && (
                  <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <p className="font-semibold text-amber-900">
                        Puntualidad · Tolerancia máxima de 5 minutos
                      </p>
                      <p className="mt-0.5 text-amber-900/85">
                        El barbero esperará únicamente <strong>5 minutos</strong> a partir de la hora de tu cita. Si no llegas dentro de ese tiempo, perderás el turno para no atrasar la agenda.
                      </p>
                    </div>
                  </div>
                )}

                {lookupResult.status === "pending_review" && lookupResult.expires_at && (
                  <div className="mt-4 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800">
                    <p className="font-semibold">Reserva pendiente sin comprobante adjunto</p>
                    <p className="mt-0.5 text-amber-900/85">
                      Para evitar bloqueos sin confirmar, este horario se liberará automáticamente a las{" "}
                      <span className="font-semibold">
                        {new Date(lookupResult.expires_at).toLocaleTimeString("es-CO", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>{" "}
                      si no se valida el pago.
                    </p>
                  </div>
                )}

                {lookupResult.cancellation_reason && (
                  <div className="mt-4 rounded-lg border border-purple-500/30 bg-purple-500/10 p-3 text-sm text-purple-800">
                    <p className="font-medium">Motivo registrado:</p>
                    <p className="mt-0.5 text-purple-900/90">{lookupResult.cancellation_reason}</p>
                  </div>
                )}

                {/* Post-Haircut VIP Payment Choice (Cash or Transfer) */}
                {(lookupResult.status === "confirmed" ||
                  lookupResult.status === "pending_review") &&
                  lookupResult.payment_method === "Efectivo en barbería" &&
                  !lookupResult.payment_receipt_url && (
                    <form
                      onSubmit={handleSubmitVipPayment}
                      className="mt-4 space-y-3 rounded-xl border border-[#d4af37]/45 bg-[#f6f5f2] p-4 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#9a7414]">
                          ✨ ¿Ya terminaste tu corte? Elige cómo pagar:
                        </span>
                        <span className="tabular-nums font-bold text-[#18181b]">
                          {formatCurrencyCOP(lookupResult.payment_amount)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {[
                          { id: "Efectivo en barbería", label: "Efectivo" },
                          ...buildPaymentOptions(paymentAccounts, false).map((o) => ({
                            id: o.id,
                            label: o.label,
                          })),
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setVipPayMethod(opt.id);
                              setVipPayError(null);
                            }}
                            className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                              vipPayMethod === opt.id
                                ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                                : "border-stone-300 bg-white text-[#64625a] hover:border-[#d4af37]/50"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {vipPayMethod !== "Efectivo en barbería" && (
                        <div className="space-y-2 rounded-lg border border-stone-200 bg-white p-3">
                          {(() => {
                            const acct = buildPaymentOptions(paymentAccounts, false).find(
                              (o) => o.id === vipPayMethod
                            );
                            if (!acct) return null;
                            return (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="text-[11px] text-[#64625a]">
                                    Transfiere a {acct.label} ({acct.holder}):
                                  </p>
                                  <p className="tabular-nums text-sm font-bold text-[#9a7414]">
                                    {acct.account}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => navigator.clipboard.writeText(acct.account)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#d4af37]/40 px-2.5 py-1.5 text-[11px] font-medium text-[#9a7414] hover:bg-[#f6f5f2]"
                                >
                                  <Copy className="h-3 w-3" />
                                  Copiar
                                </button>
                              </div>
                            );
                          })()}

                          {vipPayReceiptUrl ? (
                            <div className="flex items-center justify-between rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-800">
                              <span className="truncate font-medium">
                                ✓ {vipPayReceiptName || "Comprobante listo"}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setVipPayReceiptUrl(null);
                                  setVipPayReceiptName(null);
                                }}
                                className="text-xs underline"
                              >
                                Cambiar
                              </button>
                            </div>
                          ) : (
                            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#d4af37]/60 bg-[#f6f5f2] px-3 py-3 font-medium text-[#18181b] hover:border-[#d4af37]">
                              <Upload className="h-4 w-4 text-[#d4af37]" />
                              {vipPayUploading ? "Subiendo..." : "Subir comprobante de transferencia *"}
                              <input
                                type="file"
                                accept="image/*,application/pdf"
                                onChange={handleVipPayReceiptChange}
                                disabled={vipPayUploading}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                      )}

                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="tel"
                          inputMode="numeric"
                          required
                          maxLength={10}
                          minLength={10}
                          value={vipPayPhone}
                          onChange={(e) =>
                            setVipPayPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                          }
                          placeholder="Confirma tu WhatsApp (10 dígitos) *"
                          className="flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                        />
                        <button
                          type="submit"
                          disabled={
                            vipPaySubmitting ||
                            vipPayUploading ||
                            !/^3\d{9}$/.test(vipPayPhone) ||
                            (vipPayMethod !== "Efectivo en barbería" && !vipPayReceiptUrl)
                          }
                          className="rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-45"
                        >
                          {vipPaySubmitting ? "Guardando..." : "Confirmar forma de pago"}
                        </button>
                      </div>

                      {vipPayError && <p className="text-red-600">{vipPayError}</p>}
                      {vipPayFeedback && <p className="font-medium text-emerald-700">{vipPayFeedback}</p>}
                    </form>
                  )}

                {(lookupResult.status === "confirmed" ||
                  lookupResult.status === "pending_review") && (
                  <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-stone-200 pt-4">
                    {(lookupResult.reschedule_count ?? 0) < 1 && (
                      <button
                        type="button"
                        onClick={() => openRescheduleModal(lookupResult)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/45 bg-[#d4af37]/12 px-4 py-2 text-sm font-medium text-[#9a7414] transition hover:bg-[#d4af37]/20"
                      >
                        <RefreshCw className="h-4 w-4" />
                        Reagendar horario
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCancelModal(true)}
                      className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-500/20"
                    >
                      Cancelar mi cita
                    </button>
                  </div>
                )}

                {lookupResult.status === "cancelled_by_barber" && (
                  <div className="mt-5 flex justify-end border-t border-stone-200 pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMode("book");
                        setConfirmedAppt(null);
                      }}
                      className="rounded-lg bg-[#d4af37] px-4 py-2 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868]"
                    >
                      Seleccionar otro horario disponible
                    </button>
                  </div>
                )}
              </div>
            )}

            {showCancelModal && lookupResult && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
                <div className="w-full max-w-md rounded-xl border border-[#d4af37]/30 bg-white shadow-xs p-6 shadow-2xl">
                  <div className="flex items-start justify-between">
                    <h3 className="font-display text-2xl font-semibold text-[#18181b]">
                      Confirmar cancelación
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowCancelModal(false)}
                      className="text-[#64625a] hover:text-[#18181b]"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  <p className="mt-2 text-sm text-[#64625a]">
                    Ingresa tu número de WhatsApp para cancelar la cita{" "}
                    <span className="font-medium text-[#9a7414]">{lookupResult.booking_code}</span>.
                  </p>
                  <div className="mt-4 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[#64625a]">
                        WhatsApp registrado (10 dígitos)
                      </label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        minLength={10}
                        value={cancelPhone}
                        onChange={(e) =>
                          setCancelPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                        }
                        placeholder="Ej. 3114567890"
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-sm outline-none focus:border-[#d4af37]"
                      />
                      {cancelPhone.length > 0 && !/^3\d{9}$/.test(cancelPhone) && (
                        <p className="mt-1 text-[11px] text-amber-700">
                          Debe tener 10 dígitos y empezar por 3 ({cancelPhone.length}/10).
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#64625a]">
                        Motivo (opcional)
                      </label>
                      <textarea
                        rows={2}
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Ej. Cambio de planes"
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-sm outline-none focus:border-[#d4af37]"
                      />
                    </div>
                  </div>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCancelModal(false)}
                      className="rounded-lg border border-stone-300 px-4 py-2 text-sm text-[#18181b]/80 hover:bg-stone-200/60"
                    >
                      Volver
                    </button>
                    <button
                      type="button"
                      disabled={cancelLoading || !/^3\d{9}$/.test(cancelPhone)}
                      onClick={handleClientCancel}
                      className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
                    >
                      {cancelLoading ? "Cancelando..." : "Confirmar cancelación"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {showRescheduleModal && lookupResult && (
              <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm">
                <div className="my-6 w-full max-w-lg rounded-2xl border border-[#d4af37]/35 bg-white shadow-xs p-6 shadow-2xl">
                  <div className="flex items-start justify-between border-b border-stone-200 pb-3">
                    <div>
                      <h3 className="font-display text-2xl font-semibold text-[#18181b]">
                        Reagendar horario
                      </h3>
                      <p className="text-xs text-[#64625a]">
                        {lookupResult.booking_code} · Hasta 2 horas antes (máx. 1 cambio por cita, tu pago se mantiene)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRescheduleModal(false)}
                      className="text-[#64625a] hover:text-[#18181b]"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  <div className="mt-4 space-y-4">
                    {rescheduleError && (
                      <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{rescheduleError}</span>
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-[#64625a]">
                          1. Elige la nueva fecha
                        </label>
                        <input
                          type="date"
                          min={formatDateYMD(new Date())}
                          value={rescheduleDate}
                          onChange={(e) => {
                            const nextDate = e.target.value;
                            if (!nextDate) return;
                            setRescheduleDate(nextDate);
                            loadRescheduleAvailability(
                              lookupResult.barber_id,
                              lookupResult.service_id,
                              nextDate
                            );
                          }}
                          className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-2.5 py-1 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
                        />
                      </div>
                      <div className="mt-2 grid grid-cols-7 gap-1.5">
                        {quickDates.slice(0, 7).map((d) => {
                          const active = rescheduleDate === d;
                          const dt = parseYMD(d);
                          return (
                            <button
                              key={d}
                              type="button"
                              onClick={() => {
                                setRescheduleDate(d);
                                loadRescheduleAvailability(
                                  lookupResult.barber_id,
                                  lookupResult.service_id,
                                  d
                                );
                              }}
                              className={`flex flex-col items-center rounded-lg border py-1.5 text-xs transition ${
                                active
                                  ? "border-[#d4af37] bg-[#d4af37] font-semibold text-[#0a0a0b]"
                                  : "border-stone-200 bg-[#f6f5f2] text-[#18181b] hover:border-[#d4af37]/40"
                              }`}
                            >
                              <span className="text-[10px] opacity-80">
                                {DAY_SHORT_ES[dt.getDay()]}
                              </span>
                              <span className="tabular-nums">{dt.getDate()}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#64625a]">
                        2. Selecciona una nueva hora disponible ({formatDateSpanish(rescheduleDate)})
                      </label>
                      {rescheduleLoadingSlots ? (
                        <p className="mt-2 text-xs text-[#64625a]">Consultando horarios...</p>
                      ) : rescheduleSlots.filter((s) => s.available).length === 0 ? (
                        <p className="mt-2 rounded-lg border border-stone-200 bg-[#f6f5f2] p-3 text-xs text-[#64625a]">
                          No hay horarios libres para esta fecha. Prueba seleccionando otro día.
                        </p>
                      ) : (
                        <div className="mt-2 grid max-h-44 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4">
                          {rescheduleSlots
                            .filter((s) => s.available)
                            .map((slot) => {
                              const picked =
                                rescheduleSelectedSlot?.start_datetime === slot.start_datetime;
                              return (
                                <button
                                  key={slot.start_datetime}
                                  type="button"
                                  onClick={() => setRescheduleSelectedSlot(slot)}
                                  className={`tabular-nums rounded-lg border px-2 py-2 text-xs font-medium transition ${
                                    picked
                                      ? "border-[#d4af37] bg-[#d4af37] font-semibold text-[#0a0a0b]"
                                      : "border-stone-200 bg-[#f6f5f2] text-[#18181b] hover:border-[#d4af37]/50"
                                  }`}
                                >
                                  {formatTime12h(slot.start_time)}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#64625a]">
                        3. Confirma tu número de WhatsApp registrado (10 dígitos)
                      </label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        minLength={10}
                        value={reschedulePhone}
                        onChange={(e) =>
                          setReschedulePhone(
                            e.target.value.replace(/\D/g, "").slice(0, 10)
                          )
                        }
                        placeholder="Ej. 3114567890"
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-sm outline-none focus:border-[#d4af37]"
                      />
                      {reschedulePhone.length > 0 && !/^3\d{9}$/.test(reschedulePhone) && (
                        <p className="mt-1 text-[11px] text-amber-700">
                          Debe ser un celular colombiano de 10 dígitos que empiece por 3 ({reschedulePhone.length}/10).
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex justify-end gap-2 border-t border-stone-200 pt-4">
                    <button
                      type="button"
                      onClick={() => setShowRescheduleModal(false)}
                      className="rounded-lg border border-stone-300 px-4 py-2 text-sm text-[#18181b]/80 hover:bg-stone-200/60"
                    >
                      Volver
                    </button>
                    <button
                      type="button"
                      disabled={
                        rescheduleSubmitting ||
                        !rescheduleSelectedSlot ||
                        !/^3\d{9}$/.test(reschedulePhone)
                      }
                      onClick={handleClientReschedule}
                      className="rounded-lg bg-[#d4af37] px-4 py-2 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868] disabled:opacity-50"
                    >
                      {rescheduleSubmitting ? "Reagendando..." : "Confirmar nuevo horario"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        ) : confirmedAppt ? (
          <section className="mx-auto max-w-xl rounded-2xl border border-[#d4af37]/40 bg-white shadow-xs p-8 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div className="mt-3">
              <span
                className={`inline-block rounded-full px-3.5 py-1 text-xs font-semibold ${
                  APPOINTMENT_STATUS_META[confirmedAppt.status].badgeClass
                }`}
              >
                Estado: {APPOINTMENT_STATUS_META[confirmedAppt.status].label}
              </span>
            </div>
            <h1 className="font-display mt-3 text-4xl font-semibold text-[#18181b]">
              {confirmedAppt.status === "confirmed"
                ? "Cita confirmada en GrandMaster"
                : "Cita solicitada en GrandMaster"}
            </h1>
            <p className="mt-2 text-sm text-[#64625a]">
              {confirmedAppt.status === "confirmed" ? (
                <>
                  Tu horario quedó <strong className="text-emerald-700">Confirmado</strong> en la agenda de Jhonatan Mier.
                </>
              ) : (
                <>
                  Tu horario quedó separado en estado{" "}
                  <strong className="text-amber-700">Pendiente de revisión</strong> mientras Jhonatan Mier verifica tu pago.
                </>
              )}
            </p>
            {confirmedAppt.status === "pending_review" && confirmedAppt.expires_at && (
              <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-left text-xs text-amber-800">
                <p className="font-semibold">Importante · Reserva sin comprobante adjunto</p>
                <p className="mt-0.5 text-amber-900/85">
                  Si no se verifica el pago antes de las{" "}
                  <span className="font-semibold">
                    {new Date(confirmedAppt.expires_at).toLocaleTimeString("es-CO", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  , el turno se liberará automáticamente para otros clientes.
                </p>
              </div>
            )}

            <div className="mt-6 rounded-xl border border-[#d4af37]/30 bg-[#f6f5f2] p-5 text-left">
              <div className="flex items-center justify-between border-b border-stone-200 pb-3">
                <span className="text-xs text-[#64625a]">Código de reserva</span>
                <span className="tabular-nums rounded bg-[#d4af37]/15 px-2.5 py-1 text-sm font-bold tracking-wider text-[#9a7414]">
                  {confirmedAppt.booking_code}
                </span>
              </div>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-[#64625a]">Servicio</dt>
                  <dd className="font-medium">{confirmedAppt.service_name}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#64625a]">Barbero</dt>
                  <dd className="font-medium">{confirmedAppt.barber_name}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#64625a]">Fecha y hora</dt>
                  <dd className="tabular-nums font-medium text-[#9a7414]">
                    {formatDateTimeSpanish(confirmedAppt.start_datetime)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#64625a]">Total</dt>
                  <dd className="tabular-nums font-medium">
                    {formatCurrencyCOP(confirmedAppt.payment_amount)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#64625a]">Comprobante</dt>
                  <dd className="font-medium text-emerald-700">
                    {confirmedAppt.payment_receipt_url ? "Adjuntado" : confirmedAppt.payment_method}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/45 bg-amber-500/12 p-3.5 text-left text-xs text-amber-900">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold text-amber-950">
                  Importante · Tiempo máximo de espera: 5 minutos
                </p>
                <p className="mt-0.5 text-amber-900/90">
                  Te recomendamos llegar unos minutos antes. El barbero solo esperará <strong>5 minutos</strong> después de la hora agendada; si no estás presente, perderás el turno.
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  try {
                    window.localStorage.removeItem("gm_active_booking_code");
                  } catch {
                    // ignore
                  }
                  setConfirmedAppt(null);
                  loadAvailability();
                }}
                className="rounded-lg bg-[#d4af37] px-5 py-2.5 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868]"
              >
                Agendar otra cita
              </button>
              <button
                type="button"
                onClick={() => {
                  setLookupCode(confirmedAppt.booking_code);
                  setLookupResult(confirmedAppt);
                  saveBookingToLocal(confirmedAppt);
                  try {
                    window.localStorage.setItem("gm_client_active_mode", "lookup");
                  } catch {
                    // ignore
                  }
                  setConfirmedAppt(null);
                  setActiveMode("lookup");
                }}
                className="rounded-lg border border-[#d4af37]/35 px-5 py-2.5 text-sm font-medium text-[#9a7414] transition hover:bg-[#e6e4dc]"
              >
                Ver estado de mi reserva
              </button>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left Booking Flow */}
            <div className="space-y-6 lg:col-span-8">
              <div className="rounded-2xl border border-[#d4af37]/30 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex flex-col items-center gap-3.5 text-center">
                  <div className="relative h-24 w-36 shrink-0 overflow-hidden rounded-2xl border border-[#d4af37]/45 bg-[#141417] shadow-md sm:h-28 sm:w-44">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/grandmaster-logo.jpg"
                      alt="GrandMaster · Calidad · Estilo · Elegancia"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-[0.22em] text-[#9a7414] uppercase">
                      Calidad · Estilo · Elegancia
                    </p>
                    <h1 className="font-display mt-0.5 text-4xl font-black tracking-wider leading-tight text-[#09090b] sm:text-5xl">
                      GRANDMASTER
                    </h1>
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-sm text-[#64625a]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#9a7414]">
                        <UserIcon className="h-4 w-4" />
                        Atendido por {selectedBarber?.name || "Jhonatan Mier"} (Propietario)
                      </span>
                      <span>
                        {workingHours.length > 0
                          ? formatWorkingHoursSummary(workingHours)
                          : "Lun – Dom · 8:00 a. m. a 7:00 p. m."}
                      </span>
                      {clientNotice?.enabled && clientNotice.body && (
                        <button
                          type="button"
                          onClick={() => setShowClientNoticeModal(true)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#d4af37]/45 bg-[#d4af37]/12 px-2.5 py-0.5 text-xs font-semibold text-[#9a7414] hover:bg-[#d4af37]/20"
                        >
                          <Bell className="h-3 w-3" />
                          Ver avisos importantes
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Interactive Mobile-Friendly 3-Step Progress Bar */}
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[
                    {
                      step: "1. Servicio",
                      done: Boolean(selectedService),
                      sub: selectedService ? selectedService.name : "Elige tu corte",
                      targetId: "step-service",
                    },
                    {
                      step: "2. Horario",
                      done: Boolean(selectedSlot),
                      sub: selectedSlot
                        ? formatTime12h(selectedSlot.start_time)
                        : "Elige una hora",
                      targetId: "step-slot",
                    },
                    {
                      step: "3. Tus datos",
                      done:
                        clientName.trim().length >= 2 &&
                        isValidColombianPhone &&
                        !missingRequiredReceipt,
                      sub: selectedPaymentOption?.label || "Pago",
                      targetId: "booking-form",
                    },
                  ].map((item) => (
                    <button
                      key={item.step}
                      type="button"
                      onClick={() => {
                        document
                          .getElementById(item.targetId)
                          ?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      className={`rounded-xl border p-2.5 text-left transition ${
                        item.done
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : "border-stone-200 bg-white shadow-xs"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className={item.done ? "text-emerald-700" : "text-[#9a7414]"}>
                          {item.step}
                        </span>
                        {item.done && <Check className="h-3.5 w-3.5 text-emerald-700" />}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[#64625a]">{item.sub}</p>
                    </button>
                  ))}
                </div>
              </div>

              {errorMsg && (
                <div className="flex items-start gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-800">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Step 1: Service */}
              <section
                id="step-service"
                className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5 sm:p-6"
              >
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                    1. Elige tu corte o servicio
                  </h2>
                  <span className="text-xs text-[#64625a]">Precios en COP</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {services.map((service) => {
                    const active = selectedServiceId === service.id;
                    return (
                      <button
                        key={service.id}
                        type="button"
                        onClick={() => setSelectedServiceId(service.id)}
                        className={`rounded-xl border p-4 text-left transition ${
                          active
                            ? "border-[#d4af37] bg-[#d4af37]/10 shadow-[0_0_0_1px_rgba(212,175,55,0.4)]"
                            : "border-stone-200 bg-[#f1f0ec] hover:border-[#d4af37]/40"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-[#18181b]">{service.name}</span>
                          <span className="tabular-nums shrink-0 font-semibold text-[#9a7414]">
                            {formatCurrencyCOP(service.price)}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#64625a]">
                          {service.description}
                        </p>
                        <div className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#18181b]/75">
                          <Clock className="h-3.5 w-3.5 text-[#d4af37]" />
                          {service.duration_minutes} minutos
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Step 2: Date & Available Time Slots */}
              <section
                id="step-slot"
                className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5 sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                    2. Fecha y horario disponible
                  </h2>
                  <label className="inline-flex items-center gap-2 text-xs text-[#9a7414]">
                    <Calendar className="h-3.5 w-3.5" />
                    <span>Otra fecha:</span>
                    <input
                      type="date"
                      value={selectedDate}
                      min={formatDateYMD(new Date())}
                      onChange={(e) => {
                        if (e.target.value) setSelectedDate(e.target.value);
                      }}
                      className="rounded border border-[#d4af37]/35 bg-[#f6f5f2] px-2 py-1 text-xs text-[#18181b] outline-none focus:border-[#d4af37]"
                    />
                  </label>
                </div>

                <p className="mt-1 text-xs text-[#64625a]">
                  {formatDateSpanish(selectedDate)}
                  {availability && availability.isWorkingDay && !availability.isFullDayBlocked
                    ? ` · ${availableCount} disponibles${bookedCount > 0 ? ` · ${bookedCount} ocupados` : ""}${blockedCount > 0 ? ` · ${blockedCount} bloqueados` : ""}`
                    : ""}
                </p>

                <div className="mt-3 flex gap-2 overflow-x-auto pb-2">
                  {quickDates.map((ymd) => {
                    const d = parseYMD(ymd);
                    const wd = d.getDay();
                    const wh = workingHours.find((w) => w.day_of_week === wd);
                    const summary = daySummaries[ymd];
                    const isClosed = summary
                      ? !summary.isWorkingDay
                      : wh
                        ? wh.is_working === 0
                        : wd === 0;
                    const isFullBlocked = Boolean(summary?.isFullDayBlocked);
                    const hasPartialBlock = (summary?.partialBlocksCount ?? 0) > 0;
                    const active = selectedDate === ymd;
                    return (
                      <button
                        key={ymd}
                        type="button"
                        onClick={() => setSelectedDate(ymd)}
                        className={`flex min-w-[74px] shrink-0 flex-col items-center rounded-xl border px-2.5 py-2.5 transition ${
                          active
                            ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b]"
                            : isFullBlocked
                              ? "blocked-stripe text-rose-800 hover:brightness-110"
                              : isClosed
                                ? "border-stone-200/80 bg-[#f1f0ec] text-[#64625a]/60 hover:border-stone-300"
                                : "border-stone-200 bg-[#f1f0ec] text-[#18181b] hover:border-[#d4af37]/45"
                        }`}
                      >
                        <span className="text-[11px] font-medium">{DAY_SHORT_ES[wd]}</span>
                        <span className="tabular-nums mt-0.5 text-lg font-bold">
                          {d.getDate()}
                        </span>
                        {isClosed ? (
                          <span className="text-[10px] opacity-80">Cerrado</span>
                        ) : isFullBlocked ? (
                          <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-semibold">
                            <Lock className="h-2.5 w-2.5" />
                            Bloq.
                          </span>
                        ) : summary ? (
                          <span
                            className={`mt-0.5 inline-flex items-center gap-0.5 text-[10px] ${
                              active ? "text-[#0a0a0b]/80" : hasPartialBlock ? "text-rose-700" : "text-[#64625a]"
                            }`}
                          >
                            {hasPartialBlock && <Lock className="h-2.5 w-2.5" />}
                            {summary.availableCount} lib.
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {availability &&
                  availability.isWorkingDay &&
                  !availability.isFullDayBlocked &&
                  availability.blocks &&
                  availability.blocks.length > 0 && (
                    <div className="mt-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                        Horarios bloqueados este día:
                      </p>
                      <ul className="mt-1 space-y-0.5 text-rose-900/85">
                        {availability.blocks.map((blk) => (
                          <li key={`${blk.block_id}-${blk.start_datetime}`} className="tabular-nums">
                            {formatTime12h(blk.start_datetime.slice(11, 16))} –{" "}
                            {formatTime12h(blk.end_datetime.slice(11, 16))}
                            {blk.reason ? ` · ${blk.reason}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                <div className="mt-4">
                  {loadingSlots ? (
                    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                      {Array.from({ length: 10 }).map((_, i) => (
                        <div key={i} className="h-12 animate-pulse rounded-lg bg-stone-200/60" />
                      ))}
                    </div>
                  ) : !availability || !availability.isWorkingDay ? (
                    <div className="rounded-xl border border-stone-200 bg-[#f1f0ec] p-6 text-center">
                      <p className="font-medium text-[#18181b]">Día no laboral</p>
                      <p className="mt-1 text-sm text-[#64625a]">
                        No hay atención programada para esta fecha. Selecciona otro día.
                      </p>
                    </div>
                  ) : availability.isFullDayBlocked ? (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center">
                      <Lock className="mx-auto h-6 w-6 text-rose-600" />
                      <p className="mt-2 font-semibold text-rose-800">
                        Día bloqueado por el barbero
                      </p>
                      <p className="mt-1 text-sm text-rose-800/85">
                        {availability.fullDayBlockReason
                          ? `Motivo: ${availability.fullDayBlockReason}. `
                          : ""}
                        Por favor selecciona otra fecha disponible.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                        {availability.slots.map((slot) => {
                          const isSelected =
                            selectedSlot?.start_datetime === slot.start_datetime;
                          if (!slot.available) {
                            return (
                              <button
                                key={slot.start_datetime}
                                type="button"
                                disabled
                                title={
                                  slot.reason === "blocked"
                                    ? `Horario bloqueado${slot.block_reason ? `: ${slot.block_reason}` : ""}`
                                    : slot.reason === "booked"
                                      ? "Horario ya reservado"
                                      : "Horario pasado"
                                }
                                className={`flex flex-col items-center justify-center rounded-lg border px-2 py-2.5 text-xs ${
                                  slot.reason === "blocked"
                                    ? "blocked-stripe cursor-not-allowed text-rose-800/85"
                                    : "cursor-not-allowed border-stone-200/80 bg-[#efeee8] text-[#64625a]/55"
                                }`}
                              >
                                <span className="tabular-nums font-medium line-through">
                                  {formatTime12h(slot.start_time)}
                                </span>
                                <span className="mt-0.5 flex items-center gap-1 text-[10px]">
                                  {slot.reason === "blocked" ? (
                                    <>
                                      <Lock className="h-2.5 w-2.5" />
                                      Bloqueado
                                    </>
                                  ) : slot.reason === "booked" ? (
                                    "Ocupado"
                                  ) : (
                                    "Pasado"
                                  )}
                                </span>
                              </button>
                            );
                          }

                          return (
                            <button
                              key={slot.start_datetime}
                              type="button"
                              onClick={() => setSelectedSlot(slot)}
                              className={`tabular-nums rounded-lg border px-2 py-3 text-xs font-semibold transition ${
                                isSelected
                                  ? "border-[#d4af37] bg-[#d4af37] text-[#0a0a0b] shadow-lg"
                                  : "border-[#d4af37]/30 bg-[#f1f0ec] text-[#18181b] hover:border-[#d4af37] hover:bg-[#d4af37]/15"
                              }`}
                            >
                              {formatTime12h(slot.start_time)}
                            </button>
                          );
                        })}
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#64625a]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-sm border border-[#d4af37] bg-[#f1f0ec]" />
                          Disponible
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-sm bg-[#d4af37]" />
                          Seleccionado
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="blocked-stripe h-2.5 w-2.5 rounded-sm border" />
                          Bloqueado
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-sm bg-stone-300/70" />
                          Ocupado
                        </span>
                      </div>
                    </>
                  )}

                  {/* Daily Waitlist Signup when desired slot is taken */}
                  <div className="mt-4 rounded-xl border border-[#d4af37]/25 bg-[#f1f0ec] p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Bell className="h-4 w-4 shrink-0 text-[#d4af37]" />
                        <span className="font-medium text-[#18181b]">
                          ¿No encontraste tu hora ideal este día?
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowWaitlistForm((prev) => !prev);
                          setWaitlistErrorMsg(null);
                        }}
                        className="rounded-lg border border-[#d4af37]/40 bg-[#d4af37]/12 px-3 py-1.5 text-xs font-semibold text-[#9a7414] hover:bg-[#d4af37]/20"
                      >
                        {showWaitlistForm ? "Cerrar" : "Avísame si se libera un cupo"}
                      </button>
                    </div>

                    {waitlistSuccessMsg && (
                      <p className="mt-2.5 flex items-center gap-1.5 text-emerald-700">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        {waitlistSuccessMsg}
                      </p>
                    )}

                    {showWaitlistForm && (
                      <form onSubmit={handleJoinWaitlist} className="mt-3 space-y-2.5 border-t border-stone-200 pt-3">
                        <p className="text-[11px] text-[#64625a]">
                          Si alguien reprograma o cancela el <strong>{formatDateSpanish(selectedDate)}</strong>, te enviaremos un mensaje automático por WhatsApp al instante.
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            required
                            value={waitlistName}
                            onChange={(e) => setWaitlistName(e.target.value)}
                            placeholder="Tu nombre *"
                            className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                          />
                          <input
                            type="tel"
                            inputMode="numeric"
                            required
                            maxLength={10}
                            minLength={10}
                            value={waitlistPhone}
                            onChange={(e) =>
                              setWaitlistPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                            }
                            placeholder="WhatsApp (10 dígitos) *"
                            className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                          />
                          <input
                            type="text"
                            value={waitlistNote}
                            onChange={(e) => setWaitlistNote(e.target.value)}
                            placeholder="Hora ideal (ej. después de 6 p.m.)"
                            className="rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
                          />
                        </div>
                        {waitlistErrorMsg && (
                          <p className="text-red-600">{waitlistErrorMsg}</p>
                        )}
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={
                              waitlistSubmitting ||
                              waitlistName.trim().length < 2 ||
                              !/^3\d{9}$/.test(waitlistPhone)
                            }
                            className="rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-45"
                          >
                            {waitlistSubmitting ? "Guardando..." : "Anotarme en lista de espera"}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              </section>

              {/* Step 3: Simple Client Data + Payment & Receipt Upload */}
              <form
                id="booking-form"
                onSubmit={handleSubmitBooking}
                className="rounded-xl border border-[#d4af37]/20 bg-white shadow-xs p-5 sm:p-6"
              >
                <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                  3. Tus datos y pago del corte
                </h2>
                <p className="mt-1 text-xs text-[#64625a]">
                  Solo necesitamos tu nombre, tu WhatsApp y tu comprobante de pago para separar tu silla.
                </p>

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#18181b]/85">
                      Tu nombre *
                    </label>
                    <input
                      type="text"
                      required
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="Ej. Juan Pablo Restrepo"
                      className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2.5 text-sm outline-none focus:border-[#d4af37]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#18181b]/85">
                      WhatsApp (celular Colombia · 10 dígitos) *
                    </label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      maxLength={10}
                      minLength={10}
                      pattern="3[0-9]{9}"
                      value={clientPhone}
                      onChange={(e) =>
                        setClientPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                      }
                      placeholder="Ej. 3114567890"
                      className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3.5 py-2.5 text-sm outline-none focus:border-[#d4af37]"
                    />
                    {clientPhone.length > 0 && !isValidColombianPhone && (
                      <p className="mt-1 text-[11px] text-amber-700">
                        Debe tener exactamente 10 dígitos y empezar por 3 ({clientPhone.length}/10).
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-5 space-y-3 border-t border-stone-200 pt-5">
                  {vipValid && (
                    <div className="rounded-xl border border-[#d4af37]/50 bg-[#d4af37]/12 px-3.5 py-2.5 text-xs text-[#9a7414]">
                      <strong className="font-semibold">✨ Pase VIP / Pago en barbería activo:</strong>{" "}
                      Puedes agendar ahora y pagar en efectivo o transferencia al terminar tu corte.
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="block text-xs font-medium text-[#18181b]/85">
                      {vipValid
                        ? "Método de pago (puedes elegir pagar en barbería al finalizar)"
                        : "Método de pago anticipado (obligatorio para asegurar tu cupo)"}
                    </label>
                  </div>
                  <div className={`grid gap-2 ${paymentOptions.length >= 4 ? "grid-cols-2 sm:grid-cols-4" : paymentOptions.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                    {paymentOptions.map((opt) => {
                      const active = selectedPaymentOption.id === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPaymentMethod(opt.id)}
                          className={`rounded-lg border px-3 py-2.5 text-xs font-medium transition ${
                            active
                              ? "border-[#d4af37] bg-[#d4af37]/15 text-[#9a7414]"
                              : "border-stone-200 bg-[#f1f0ec] text-[#64625a] hover:border-[#d4af37]/40 hover:text-[#18181b]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d4af37]/25 bg-[#f6f5f2] p-4">
                    <div>
                      <p className="text-xs text-[#64625a]">
                        {selectedPaymentOption.requiresReceipt
                          ? `Transfiere ${selectedService ? formatCurrencyCOP(selectedService.price) : ""} a ${selectedPaymentOption.label}:`
                          : selectedPaymentOption.label}
                      </p>
                      <p className="tabular-nums mt-0.5 text-base font-semibold text-[#9a7414]">
                        {selectedPaymentOption.account}
                      </p>
                      <p className="text-xs text-[#64625a]">
                        Titular: {selectedPaymentOption.holder}
                      </p>
                    </div>
                    {selectedPaymentOption.requiresReceipt && (
                      <button
                        type="button"
                        onClick={handleCopyAccount}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/35 px-3 py-2 text-xs font-medium text-[#9a7414] hover:bg-[#e6e4dc]"
                      >
                        {copiedAccount ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedAccount ? "Copiado" : "Copiar cuenta"}
                      </button>
                    )}
                  </div>

                  {selectedPaymentOption.requiresReceipt ? (
                    <div>
                      <label className="block text-xs font-medium text-[#18181b]/85">
                        Adjuntar comprobante de pago *{" "}
                        <span className="text-[#9a7414]">
                          (Obligatorio para {selectedPaymentOption.label} · JPG, PNG o PDF, máx. 5 MB)
                        </span>
                      </label>

                      {receiptUrl ? (
                        <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
                          <div className="flex items-center gap-3 overflow-hidden">
                            {isPdfReceipt ? (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#f6f5f2] text-emerald-700">
                                <FileText className="h-6 w-6" />
                              </div>
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={receiptUrl}
                                alt="Comprobante adjunto"
                                className="h-12 w-12 shrink-0 rounded-lg border border-stone-300 object-cover"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-emerald-800">
                                {receiptName || "Comprobante adjuntado"}
                              </p>
                              <a
                                href={receiptUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] text-[#9a7414] underline"
                              >
                                Ver archivo
                              </a>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setReceiptUrl(null);
                              setReceiptName(null);
                            }}
                            className="rounded-lg border border-stone-300 p-1.5 text-[#64625a] hover:text-[#18181b]"
                            aria-label="Quitar comprobante"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <label className="mt-2 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#d4af37]/50 bg-[#f1f0ec] px-4 py-5 text-center transition hover:border-[#d4af37] hover:bg-[#e6e4dc]">
                          <Upload className="h-5 w-5 text-[#d4af37]" />
                          <span className="mt-2 text-xs font-medium text-[#18181b]">
                            {uploadingReceipt
                              ? "Subiendo comprobante..."
                              : "Toca aquí para subir tu captura o comprobante (obligatorio)"}
                          </span>
                          <span className="mt-0.5 text-[11px] text-[#64625a]">
                            JPG, PNG, WEBP o PDF
                          </span>
                          <input
                            id="receipt-file-input"
                            type="file"
                            accept="image/*,application/pdf"
                            onChange={handleReceiptFileChange}
                            disabled={uploadingReceipt}
                            className="hidden"
                          />
                        </label>
                      )}
                      <p className="mt-2 rounded-lg border border-stone-200 bg-[#f6f5f2]/90 px-3 py-2 text-[11px] text-[#64625a]">
                        <strong className="text-[#9a7414]">¿Solo manejas efectivo?</strong>{" "}
                        Puedes consignar en cualquier corresponsal Nequi / Bancolombia y subir foto del recibo, o acercarte a la barbería para pagar por anticipado y separar tu turno.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800">
                      Pagas directamente en la barbería al llegar a tu cita. No necesitas adjuntar comprobante.
                    </div>
                  )}

                  {/* 5-Minute Punctuality Warning before booking */}
                  <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/45 bg-amber-500/12 p-3.5 text-xs text-amber-900">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <p className="font-semibold text-amber-950">
                        Advertencia de puntualidad · Máximo 5 minutos de espera
                      </p>
                      <p className="mt-0.5 text-amber-900/90">
                        El barbero esperará únicamente <strong>5 minutos</strong> después de la hora agendada. Si no llegas a tiempo, <strong>pierdes el turno</strong> para respetar el horario de los siguientes clientes.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-6 lg:hidden">
                  {missingRequiredReceipt && (
                    <p className="mb-2 text-center text-xs text-amber-700">
                      Sube el comprobante de {selectedPaymentOption.label} para habilitar el botón de reserva.
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      uploadingReceipt ||
                      !selectedSlot ||
                      !isValidColombianPhone ||
                      missingRequiredReceipt
                    }
                    className="w-full rounded-lg bg-[#d4af37] px-5 py-3 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {submitting ? "Registrando reserva..." : "Confirmar solicitud de cita"}
                  </button>
                </div>
              </form>
            </div>

            {/* Right Sticky Summary */}
            <aside className="lg:col-span-4">
              <div className="sticky top-24 rounded-xl border border-[#d4af37]/30 bg-white shadow-xs p-6">
                <h3 className="font-display text-2xl font-semibold text-[#18181b]">
                  Resumen de reserva
                </h3>
                <dl className="mt-4 space-y-3 border-b border-stone-200 pb-4 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#64625a]">Barbería</dt>
                    <dd className="text-right font-medium text-[#9a7414]">GrandMaster</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#64625a]">Barbero</dt>
                    <dd className="text-right font-medium">
                      {selectedBarber ? selectedBarber.name : "Jhonatan Mier"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#64625a]">Servicio</dt>
                    <dd className="text-right font-medium">
                      {selectedService ? selectedService.name : "Sin elegir"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#64625a]">Fecha</dt>
                    <dd className="text-right font-medium">
                      {formatDateSpanish(selectedDate)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#64625a]">Hora</dt>
                    <dd className="tabular-nums text-right font-semibold text-[#9a7414]">
                      {selectedSlot
                        ? `${formatTime12h(selectedSlot.start_time)} – ${formatTime12h(selectedSlot.end_time)}`
                        : "Selecciona un horario"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#64625a]">Comprobante</dt>
                    <dd className="text-right text-xs font-medium">
                      {!selectedPaymentOption.requiresReceipt ? (
                        <span className="text-emerald-700">Pago en barbería</span>
                      ) : receiptUrl ? (
                        <span className="text-emerald-700">Adjunto listo ✓</span>
                      ) : (
                        <span className="text-amber-700">Falta subir comprobante *</span>
                      )}
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 flex items-baseline justify-between">
                  <span className="text-sm text-[#64625a]">Total</span>
                  <span className="tabular-nums font-display text-3xl font-semibold text-[#9a7414]">
                    {selectedService ? formatCurrencyCOP(selectedService.price) : "$0 COP"}
                  </span>
                </div>

                <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900">
                  <strong>⏱️ Nota importante:</strong> El barbero solo esperará <strong>5 minutos</strong> en tu hora agendada; pasado ese tiempo se pierde el turno.
                </div>

                {missingRequiredReceipt && (
                  <p className="mt-4 hidden rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-center text-xs text-amber-800 lg:block">
                    Sube el comprobante de <strong>{selectedPaymentOption.label}</strong> para habilitar la reserva.
                  </p>
                )}

                <button
                  type="submit"
                  form="booking-form"
                  disabled={
                    submitting ||
                    uploadingReceipt ||
                    !selectedSlot ||
                    !isValidColombianPhone ||
                    missingRequiredReceipt
                  }
                  className="mt-4 hidden w-full rounded-lg bg-[#d4af37] px-5 py-3 text-sm font-semibold text-[#0a0a0b] transition hover:bg-[#e8c868] disabled:cursor-not-allowed disabled:opacity-45 lg:block"
                >
                  {submitting ? "Registrando reserva..." : "Confirmar solicitud de cita"}
                </button>
              </div>
            </aside>

            {/* Floating Mobile Action Bar */}
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#d4af37]/30 bg-white/95 px-4 py-3 backdrop-blur-md lg:hidden">
              <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#18181b]">
                    {selectedService ? selectedService.name : "Elige un servicio"}
                    {selectedSlot
                      ? ` · ${formatTime12h(selectedSlot.start_time)}`
                      : " · Sin hora"}
                  </p>
                  <p className="tabular-nums text-sm font-bold text-[#9a7414]">
                    {selectedService ? formatCurrencyCOP(selectedService.price) : "$0 COP"}
                  </p>
                </div>

                {!selectedSlot ? (
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById("step-slot")
                        ?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                    className="shrink-0 rounded-lg bg-[#d4af37] px-4 py-2.5 text-xs font-semibold text-[#0a0a0b]"
                  >
                    Elegir horario
                  </button>
                ) : clientName.trim().length < 2 || !isValidColombianPhone ? (
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById("booking-form")
                        ?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                    className="shrink-0 rounded-lg bg-[#d4af37] px-4 py-2.5 text-xs font-semibold text-[#0a0a0b]"
                  >
                    Completar datos
                  </button>
                ) : missingRequiredReceipt ? (
                  <button
                    type="button"
                    onClick={() =>
                      document.getElementById("receipt-file-input")?.click()
                    }
                    className="shrink-0 rounded-lg bg-[#d4af37] px-4 py-2.5 text-xs font-semibold text-[#0a0a0b]"
                  >
                    Subir comprobante
                  </button>
                ) : (
                  <button
                    type="submit"
                    form="booking-form"
                    disabled={submitting || uploadingReceipt}
                    className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white"
                  >
                    {submitting ? "Reservando..." : "Confirmar cita"}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Punctuality Confirmation Modal (5-Minute Rule) */}
      {showPunctualityModal && selectedSlot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!submitting) setShowPunctualityModal(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#d4af37] bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-500/45 bg-amber-500/15 text-amber-700">
                  <Clock className="h-6 w-6" />
                </div>
                <div>
                  <span className="inline-block rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-amber-800 uppercase">
                    Aviso importante
                  </span>
                  <h3 className="font-display mt-0.5 text-2xl font-bold text-[#18181b]">
                    Política de puntualidad
                  </h3>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowPunctualityModal(false)}
                className="rounded-lg p-1 text-[#64625a] hover:bg-[#f1f0ec] hover:text-[#18181b]"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-amber-500/45 bg-amber-500/10 p-4 text-sm text-amber-950">
              <p className="font-semibold">
                ⏱️ El barbero solamente esperará 5 minutos
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-amber-900">
                Para respetar el tiempo de todos los clientes, el barbero esperará máximo{" "}
                <strong className="underline">5 minutos</strong> a partir de la hora agendada.{" "}
                <strong>Si no llegas dentro de esos 5 minutos, pierdes el turno.</strong>
              </p>
            </div>

            <div className="mt-4 rounded-xl border border-stone-200 bg-[#f6f5f2] p-3.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#64625a]">Cliente:</span>
                <span className="font-semibold text-[#18181b]">{clientName}</span>
              </div>
              <div className="mt-1.5 flex justify-between gap-2">
                <span className="text-[#64625a]">Servicio:</span>
                <span className="font-semibold text-[#18181b]">
                  {selectedService?.name} ({selectedService ? formatCurrencyCOP(selectedService.price) : ""})
                </span>
              </div>
              <div className="mt-1.5 flex justify-between gap-2">
                <span className="text-[#64625a]">Fecha y hora:</span>
                <span className="tabular-nums font-bold text-[#9a7414]">
                  {formatDateSpanish(selectedDate)} · {formatTime12h(selectedSlot.start_time)}
                </span>
              </div>
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowPunctualityModal(false)}
                className="rounded-xl border border-stone-300 bg-[#f6f5f2] px-4 py-2.5 text-xs font-semibold text-[#64625a] transition hover:bg-[#e6e4dc] hover:text-[#18181b]"
              >
                Volver / Cambiar hora
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={executeConfirmedBooking}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#d4af37] px-5 py-2.5 text-xs font-bold text-[#0a0a0b] shadow-md transition hover:bg-[#e8c868] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {submitting ? "Confirmando cita..." : "Entendido, confirmar mi cita"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Barber Configurable Welcome Notice Modal */}
      {showClientNoticeModal && clientNotice?.enabled && clientNotice.body && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => {
            try {
              window.sessionStorage.setItem(
                "gm_dismissed_notice",
                `${clientNotice.title}|${clientNotice.body}`
              );
            } catch {
              // ignore
            }
            setShowClientNoticeModal(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#d4af37] bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-stone-200 pb-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#d4af37]/45 bg-[#d4af37]/15 text-[#9a7414]">
                  <Bell className="h-5 w-5" />
                </div>
                <div>
                  <span className="inline-block rounded-full bg-[#d4af37]/15 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#9a7414] uppercase">
                    GrandMaster · Aviso para clientes
                  </span>
                  <h3 className="font-display mt-0.5 text-2xl font-bold text-[#18181b]">
                    {clientNotice.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  try {
                    window.sessionStorage.setItem(
                      "gm_dismissed_notice",
                      `${clientNotice.title}|${clientNotice.body}`
                    );
                  } catch {
                    // ignore
                  }
                  setShowClientNoticeModal(false);
                }}
                className="rounded-lg p-1 text-[#64625a] hover:bg-[#f1f0ec] hover:text-[#18181b]"
                aria-label="Cerrar aviso"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5 rounded-xl border border-[#d4af37]/30 bg-[#f6f5f2] p-4">
              {clientNotice.body
                .split(/\r?\n/)
                .map((line) => line.replace(/^[•\-*]\s*/, "").trim())
                .filter(Boolean)
                .map((line, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-xs leading-relaxed text-[#18181b]">
                    <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#d4af37]" />
                    <span>{line}</span>
                  </div>
                ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  try {
                    window.sessionStorage.setItem(
                      "gm_dismissed_notice",
                      `${clientNotice.title}|${clientNotice.body}`
                    );
                  } catch {
                    // ignore
                  }
                  setShowClientNoticeModal(false);
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#d4af37] px-5 py-2.5 text-xs font-bold text-[#0a0a0b] shadow-md transition hover:bg-[#e8c868] sm:w-auto"
              >
                <CheckCircle2 className="h-4 w-4" />
                Entendido, continuar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
