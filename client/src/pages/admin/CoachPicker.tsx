import { useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import type { AdminAccount, AdminCustomer } from '../../lib/types'

/**
 * The responsible coach of the customer (Yarin's answer of 15 Dec): the admin who gets this customer's hand-overs.
 * "כל המלווים" = no coach set; every admin gets them.
 */
export function CoachPicker({ customer, onSaved }: { customer: AdminCustomer; onSaved: (c: AdminCustomer) => void }) {
  const [admins, setAdmins] = useState<AdminAccount[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    api<{ admins: AdminAccount[] }>('/admin/admins')
      .then((r) => live && setAdmins(r.admins))
      .catch(() => live && setAdmins([]))
    return () => {
      live = false
    }
  }, [])

  const change = async (coachId: string) => {
    setSaving(true)
    setError('')
    try {
      const r = await api<{ customer: AdminCustomer }>(`/admin/customers/${customer.id}/coach`, { method: 'PUT', body: { coachId: coachId || null } })
      onSaved(r.customer)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const current = customer.coachId ?? ''
  const known = !current || (admins ?? []).some((a) => a.id === current)
  return (
    <>
      <select
        className="select adm-coach-pick"
        value={current}
        disabled={saving || admins === null}
        onChange={(e) => void change(e.target.value)}
        aria-label="מלווה אחראי/ת"
      >
        <option value="">כל המלווים</option>
        {(admins ?? []).map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        {!known && <option value={current}>{admins === null ? 'טוען…' : 'מלווה שנמחק/ה'}</option>}
      </select>
      {error && <small className="adm-coach-pick__error" role="alert">{error}</small>}
    </>
  )
}
