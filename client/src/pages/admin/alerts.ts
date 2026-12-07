import { api } from '../../lib/api'

// Shared by the bell (PDF task 61) and the control center (task 34): an alert that was read or handled in one of
// them updates the other at once.

/** A window event: the alerts changed (read, moved, snoozed, closed); the bell loads its list again. */
export const ALERTS_CHANGED = 'adm-alerts-changed'

export const alertsChanged = () => window.dispatchEvent(new Event(ALERTS_CHANGED))

/** The alert in the control center, open and in view. */
export const alertLink = (key: string) => `/admin/control?alert=${encodeURIComponent(key)}`

/** Mark alerts as read for this admin (no keys: all of them). */
export async function markAlertsRead(keys?: string[]): Promise<void> {
  await api('/admin/alerts/read', { body: keys ? { keys } : {} }).catch(() => undefined)
  alertsChanged()
}
