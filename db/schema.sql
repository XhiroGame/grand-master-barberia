PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- ============================================================================
-- 1. USUARIOS (Administradores y Barberos)
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'barber')),
  phone TEXT,
  specialty TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ============================================================================
-- 2. SERVICIOS DE LA BARBERÍA
-- ============================================================================
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes >= 15 AND duration_minutes <= 240),
  price INTEGER NOT NULL CHECK (price >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);

-- ============================================================================
-- 3. HORARIOS LABORALES BASE POR BARBERO
--    day_of_week: 0 = Domingo, 1 = Lunes, ..., 6 = Sábado
-- ============================================================================
CREATE TABLE IF NOT EXISTS working_hours (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  barber_id INTEGER NOT NULL,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL CHECK (length(start_time) = 5),
  end_time TEXT NOT NULL CHECK (length(end_time) = 5 AND end_time > start_time),
  is_working INTEGER NOT NULL DEFAULT 1 CHECK (is_working IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE(barber_id, day_of_week),
  FOREIGN KEY (barber_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ============================================================================
-- 4. BLOQUEOS DE DISPONIBILIDAD / AGENDA
-- ============================================================================
CREATE TABLE IF NOT EXISTS schedule_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  barber_id INTEGER NOT NULL,
  block_scope TEXT NOT NULL CHECK (block_scope IN ('full_day', 'time_range')),
  block_type TEXT NOT NULL CHECK (block_type IN ('one_time', 'recurring')),
  start_datetime TEXT NOT NULL CHECK (length(start_datetime) = 16),
  end_datetime TEXT NOT NULL CHECK (length(end_datetime) = 16 AND end_datetime > start_datetime),
  recurrence_pattern TEXT CHECK (recurrence_pattern IS NULL OR recurrence_pattern IN ('daily', 'weekly')),
  recurrence_days TEXT, -- JSON array ej. "[3]" para Miércoles
  recurrence_until TEXT, -- YYYY-MM-DD opcional
  reason TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by_user_id INTEGER NOT NULL,
  updated_by_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (block_type = 'one_time' AND recurrence_pattern IS NULL)
    OR
    (block_type = 'recurring' AND recurrence_pattern IS NOT NULL)
  ),
  FOREIGN KEY (barber_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_blocks_barber_active
  ON schedule_blocks(barber_id, is_active, block_type, start_datetime, end_datetime);

-- ============================================================================
-- 5. CITAS Y PAGOS
-- ============================================================================
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_code TEXT NOT NULL UNIQUE,
  barber_id INTEGER NOT NULL,
  service_id INTEGER NOT NULL,
  client_name TEXT NOT NULL CHECK (length(trim(client_name)) > 0),
  client_phone TEXT NOT NULL CHECK (length(trim(client_phone)) >= 7),
  client_email TEXT,
  start_datetime TEXT NOT NULL CHECK (length(start_datetime) = 16),
  end_datetime TEXT NOT NULL CHECK (length(end_datetime) = 16 AND end_datetime > start_datetime),
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
    status IN (
      'pending_review',
      'confirmed',
      'rejected',
      'cancelled_by_client',
      'cancelled_by_barber'
    )
  ),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    payment_status IN ('pending', 'verified', 'rejected', 'refunded')
  ),
  payment_method TEXT NOT NULL DEFAULT 'Nequi',
  payment_reference TEXT,
  payment_receipt_url TEXT,
  payment_receipt_name TEXT,
  payment_amount INTEGER NOT NULL CHECK (payment_amount >= 0),
  notes TEXT,
  expires_at TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0,
  cancelled_at TEXT,
  cancelled_by_user_id INTEGER,
  cancelled_by_role TEXT CHECK (
    cancelled_by_role IS NULL OR cancelled_by_role IN ('admin', 'barber', 'client')
  ),
  cancellation_reason TEXT,
  whatsapp_notified_at TEXT,
  reminder_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (barber_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT,
  FOREIGN KEY (cancelled_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_appointments_barber_time
  ON appointments(barber_id, start_datetime, end_datetime, status);

CREATE INDEX IF NOT EXISTS idx_appointments_status
  ON appointments(status, start_datetime);

-- ============================================================================
-- 6. HISTORIAL INMUTABLE DE CANCELACIONES
-- ============================================================================
CREATE TABLE IF NOT EXISTS appointment_cancellations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL CHECK (new_status IN ('cancelled_by_barber', 'cancelled_by_client', 'rejected')),
  reason TEXT,
  cancelled_by_user_id INTEGER,
  cancelled_by_name TEXT NOT NULL,
  cancelled_by_role TEXT NOT NULL CHECK (cancelled_by_role IN ('admin', 'barber', 'client')),
  cancelled_at TEXT NOT NULL,
  whatsapp_message TEXT,
  whatsapp_opened_at TEXT,
  FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE RESTRICT,
  FOREIGN KEY (cancelled_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_cancellations_appointment
  ON appointment_cancellations(appointment_id, cancelled_at);

-- ============================================================================
-- 7. REGISTRO DE AUDITORÍA DE MODIFICACIONES
-- ============================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('appointment', 'schedule_block', 'working_hours')),
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  performed_by_user_id INTEGER,
  performed_by_name TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (performed_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_audit_entity
  ON audit_logs(entity_type, entity_id, created_at);

-- ============================================================================
-- 8. SESIONES ADMINISTRATIVAS
-- ============================================================================
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ============================================================================
-- 8.1 CONFIGURACIÓN DE AUTOMATIZACIÓN POR BARBERO
-- ============================================================================
CREATE TABLE IF NOT EXISTS barber_settings (
  barber_id INTEGER PRIMARY KEY,
  auto_confirm_bookings INTEGER NOT NULL DEFAULT 0 CHECK (auto_confirm_bookings IN (0, 1)),
  auto_expire_unpaid_minutes INTEGER NOT NULL DEFAULT 15 CHECK (auto_expire_unpaid_minutes >= 0 AND auto_expire_unpaid_minutes <= 1440),
  reschedule_min_hours INTEGER NOT NULL DEFAULT 2 CHECK (reschedule_min_hours >= 0 AND reschedule_min_hours <= 72),
  owner_whatsapp TEXT NOT NULL DEFAULT '3001234567',
  nequi_account TEXT NOT NULL DEFAULT '300 123 4567',
  bancolombia_account TEXT NOT NULL DEFAULT 'Ahorros · 000-123456-78',
  daviplata_account TEXT NOT NULL DEFAULT '300 123 4567',
  account_holder_name TEXT NOT NULL DEFAULT 'Jhonatan Mier',
  wa_notify_owner_new_booking INTEGER NOT NULL DEFAULT 1 CHECK (wa_notify_owner_new_booking IN (0, 1)),
  wa_auto_send_confirm INTEGER NOT NULL DEFAULT 1 CHECK (wa_auto_send_confirm IN (0, 1)),
  wa_auto_send_cancel INTEGER NOT NULL DEFAULT 1 CHECK (wa_auto_send_cancel IN (0, 1)),
  wa_auto_send_reminder INTEGER NOT NULL DEFAULT 1 CHECK (wa_auto_send_reminder IN (0, 1)),
  reminder_hours_before INTEGER NOT NULL DEFAULT 2 CHECK (reminder_hours_before >= 1 AND reminder_hours_before <= 48),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (barber_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ============================================================================
-- 8.2 LISTA DE ESPERA AUTOMÁTICA POR DÍA
-- ============================================================================
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  barber_id INTEGER NOT NULL,
  service_id INTEGER NOT NULL,
  desired_date TEXT NOT NULL CHECK (length(desired_date) = 10),
  preferred_time_note TEXT,
  client_name TEXT NOT NULL CHECK (length(trim(client_name)) > 0),
  client_phone TEXT NOT NULL CHECK (length(trim(client_phone)) = 10),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'booked', 'expired')),
  notified_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (barber_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_waitlist_date_status
  ON waitlist_entries(barber_id, desired_date, status);

-- ============================================================================
-- 9. TRIGGERS DE VALIDACIÓN A NIVEL DE BASE DE DATOS
-- ============================================================================

-- 9.1 Impedir eliminación de registros históricos de citas
CREATE TRIGGER IF NOT EXISTS trg_no_delete_appointments
BEFORE DELETE ON appointments
BEGIN
  SELECT RAISE(ABORT, 'No está permitido eliminar registros históricos de citas');
END;

-- 9.2 Impedir eliminación del historial de cancelaciones
CREATE TRIGGER IF NOT EXISTS trg_no_delete_cancellations
BEFORE DELETE ON appointment_cancellations
BEGIN
  SELECT RAISE(ABORT, 'No está permitido eliminar el historial de cancelaciones');
END;

-- 9.3 Impedir citas duplicadas o superpuestas con citas activas (INSERT)
CREATE TRIGGER IF NOT EXISTS trg_prevent_overlap_appointments_insert
BEFORE INSERT ON appointments
WHEN NEW.status IN ('confirmed', 'pending_review')
BEGIN
  SELECT RAISE(ABORT, 'Conflicto de horario: ya existe una cita activa en ese rango')
  WHERE EXISTS (
    SELECT 1 FROM appointments a
    WHERE a.barber_id = NEW.barber_id
      AND a.status IN ('confirmed', 'pending_review')
      AND a.start_datetime < NEW.end_datetime
      AND a.end_datetime > NEW.start_datetime
  );
END;

-- 9.4 Impedir citas duplicadas o superpuestas con citas activas (UPDATE)
CREATE TRIGGER IF NOT EXISTS trg_prevent_overlap_appointments_update
BEFORE UPDATE OF start_datetime, end_datetime, barber_id, status ON appointments
WHEN NEW.status IN ('confirmed', 'pending_review')
BEGIN
  SELECT RAISE(ABORT, 'Conflicto de horario: ya existe una cita activa en ese rango')
  WHERE EXISTS (
    SELECT 1 FROM appointments a
    WHERE a.id != NEW.id
      AND a.barber_id = NEW.barber_id
      AND a.status IN ('confirmed', 'pending_review')
      AND a.start_datetime < NEW.end_datetime
      AND a.end_datetime > NEW.start_datetime
  );
END;

-- 9.5 Impedir agendar sobre un bloqueo único activo (INSERT)
CREATE TRIGGER IF NOT EXISTS trg_prevent_booking_in_onetime_block_insert
BEFORE INSERT ON appointments
WHEN NEW.status IN ('confirmed', 'pending_review')
BEGIN
  SELECT RAISE(ABORT, 'Horario bloqueado: no se puede agendar en un horario bloqueado')
  WHERE EXISTS (
    SELECT 1 FROM schedule_blocks b
    WHERE b.barber_id = NEW.barber_id
      AND b.is_active = 1
      AND b.block_type = 'one_time'
      AND b.start_datetime < NEW.end_datetime
      AND b.end_datetime > NEW.start_datetime
  );
END;

-- 9.6 Impedir reagendar o reactivar una cita sobre un bloqueo único activo (UPDATE)
CREATE TRIGGER IF NOT EXISTS trg_prevent_booking_in_onetime_block_update
BEFORE UPDATE OF start_datetime, end_datetime, barber_id, status ON appointments
WHEN NEW.status IN ('confirmed', 'pending_review')
  AND (
    OLD.start_datetime != NEW.start_datetime
    OR OLD.end_datetime != NEW.end_datetime
    OR OLD.barber_id != NEW.barber_id
    OR OLD.status NOT IN ('confirmed', 'pending_review')
  )
BEGIN
  SELECT RAISE(ABORT, 'Horario bloqueado: no se puede agendar en un horario bloqueado')
  WHERE EXISTS (
    SELECT 1 FROM schedule_blocks b
    WHERE b.barber_id = NEW.barber_id
      AND b.is_active = 1
      AND b.block_type = 'one_time'
      AND b.start_datetime < NEW.end_datetime
      AND b.end_datetime > NEW.start_datetime
  );
END;
