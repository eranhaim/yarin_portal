// The states of a problem report, shared by the "תקלה" tab and the team page.

export type ComplaintSide = 'customer' | 'admin'
export type ComplaintStatus = 'open' | 'in_progress' | 'fixed' | 'needs_human' | 'wont_fix'

export const STATUS_LABEL: Record<ComplaintStatus, { label: string; chip: string }> = {
  open: { label: 'התקבל', chip: 'chip--brand' },
  in_progress: { label: 'בטיפול', chip: 'chip--warn' },
  fixed: { label: 'תוקן', chip: 'chip--success' },
  needs_human: { label: 'הצוות בודק', chip: 'chip--warn' },
  wont_fix: { label: 'סגור בלי שינוי', chip: '' },
}
