import { useSearchParams } from 'react-router'
import { Notebook } from '../../../components/notebook/Notebook'
import { customerNotebookLink } from '../../../components/notebook/links'
import { LearningTabs } from './LearningTabs'

// "מחברת למידה אישית" (PDF task 14): the customer's own summaries and insights, the feedback they got and the points
// to keep practicing. "?lesson=<id>" opens the summary of that lesson.

export function NotebookPage() {
  const [params] = useSearchParams()
  return (
    <div className="metric metric--learn">
      <LearningTabs />
      <header className="learn-head">
        <span className="gta-eyebrow">המחברת שלי</span>
        <h1 className="gta-title">מה למדתי, ומה להמשיך לתרגל</h1>
        <p>כאן נשמרים הסיכומים והתובנות שלכם, וגם המשוב שקיבלתם על העבודות ובתרגולים. כל משוב חדש נכנס לכאן לבד.</p>
      </header>
      <Notebook path="/me/notebook" viewer="customer" sourceLink={customerNotebookLink} initialLesson={params.get('lesson')} />
    </div>
  )
}
