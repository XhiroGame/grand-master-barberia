const CHANNEL_NAME = "grandmaster-schedule-sync";

export function notifyScheduleChanged(): void {
  if (typeof window === "undefined") return;
  try {
    const bc = new BroadcastChannel(CHANNEL_NAME);
    bc.postMessage({ type: "refresh", ts: Date.now() });
    bc.close();
  } catch {
    // BroadcastChannel unsupported
  }
  try {
    window.localStorage.setItem("gm_schedule_sync_ts", String(Date.now()));
  } catch {
    // ignore
  }
}

export function subscribeScheduleChanged(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = () => onChange();
  } catch {
    bc = null;
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === "gm_schedule_sync_ts") onChange();
  };
  const onFocus = () => onChange();
  const onVisibility = () => {
    if (document.visibilityState === "visible") onChange();
  };

  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);

  const timer = window.setInterval(() => {
    if (document.visibilityState === "visible") onChange();
  }, 5000);

  return () => {
    if (bc) bc.close();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
    window.clearInterval(timer);
  };
}
