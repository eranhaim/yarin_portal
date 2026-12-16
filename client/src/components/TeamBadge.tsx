import { useTeamEdit, useTeamEdits, type TeamEdit } from '../lib/teamEdits'
import { Icon } from './Icon'
import './TeamBadge.css'

const dateOf = (at: string) => new Date(at).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })

function Badge({ edit }: { edit: TeamEdit }) {
  const by = edit.by || 'הצוות'
  return (
    <span className="team-badge" title={`${by} ערך את זה בשבילכם (${dateOf(edit.at)}). שינוי שלכם מוריד את הסימון.`}>
      <Icon name="edit" size={12} /> נערך ע״י {by}
    </span>
  )
}

/** "נערך ע״י ירין": a team member changed this field for the customer. */
export function TeamBadge({ k }: { k: string }) {
  const edit = useTeamEdit(k)
  return edit ? <Badge edit={edit} /> : null
}

/** The same badge for a whole card: any of its fields (keys that start with the prefix). */
export function TeamCardBadge({ prefix }: { prefix: string }) {
  const list = useTeamEdits(prefix)
  if (list.length === 0) return null
  const last = list.reduce((a, b) => (a.at > b.at ? a : b))
  return <Badge edit={last} />
}
