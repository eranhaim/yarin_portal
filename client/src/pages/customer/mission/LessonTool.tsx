import { Link } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import type { MyTask } from '../../../lib/types'
import './lessonTool.css'

// A lesson whose work is done in a tool of the portal, not in the tables of its work screen (Yarin's 12/10 list):
// lesson 12 (the hook-warehouse practice) and lesson 07 (the weekly content routine). The tool fills the tables of
// the work screen by itself, so the lesson only links to it. Which lesson it is comes from the ids of its tables.

type Tool = { to: string; icon: IconName; title: string; text: string; go: string }

const TOOLS: { fields: string[]; tool: Tool }[] = [
  {
    fields: ['hook_options', 'scripts_overview'],
    tool: {
      to: '/business/content/hook-practice',
      icon: 'sparkles',
      title: 'התסריטים וההוקים שלכם כבר מחכים בכלי התרגול',
      text: 'אין מה להעתיק: עשרת התסריטים משיעור 10 וההוקים משיעור 11 כבר שם, עם הרעיון, הקהל, המסר וההוק הנוכחי. מה שתכתבו בכלי נכנס לבד לטבלאות של מסך העבודה הזה.',
      go: 'לתרגול מחסן ההוקים',
    },
  },
  {
    fields: ['content_windows'],
    tool: {
      to: '/business/content/routine',
      icon: 'clock',
      title: 'את השגרה קובעים בכלי העבודה, לא בטבלה',
      text: 'קבעו שם יעד שבועי וחלונות עבודה. החלונות נכנסים ליומן שלכם, ו״תכננתי מול ביצעתי״ מתמלא לבד מניהול התוכן. הטבלאות של מסך העבודה הזה מתעדכנות משם.',
      go: 'לשגרת התוכן שלי',
    },
  },
]

function lessonToolOf(task: Pick<MyTask, 'worksheet'>): Tool | null {
  const ids = new Set((task.worksheet?.sections ?? []).flatMap((s) => s.fields.map((f) => f.id)))
  return TOOLS.find((t) => t.fields.some((id) => ids.has(id)))?.tool ?? null
}

export function LessonTool({ task }: { task: Pick<MyTask, 'worksheet'> }) {
  const tool = lessonToolOf(task)
  if (!tool) return null
  return (
    <aside className="lesson-tool">
      <span className="lesson-tool__icon" aria-hidden>
        <Icon name={tool.icon} size={24} />
      </span>
      <div className="lesson-tool__text">
        <b>{tool.title}</b>
        <p>{tool.text}</p>
      </div>
      <Link className="btn btn--game" to={tool.to}>
        {tool.go}
        <Icon name="chevronRight" size={16} />
      </Link>
    </aside>
  )
}
