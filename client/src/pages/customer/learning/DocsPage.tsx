import { BusinessDocs } from '../../../components/docs/BusinessDocs'
import { customerDocLink } from '../../../components/docs/links'
import { LearningTabs } from './LearningTabs'

// "מסמכי העסק" (PDF task 13): everything the customer built for the business, in fixed places. The work of each lesson
// and each follow-up task comes in by itself, with the latest version and its feedback.

export function DocsPage() {
  return (
    <div className="metric metric--learn">
      <LearningTabs />
      <header className="learn-head">
        <span className="gta-eyebrow">מסמכי העסק</span>
        <h1 className="gta-title">כל מה שבניתם לעסק, במקום אחד</h1>
        <p>כל עבודה שתגישו נכנסת לכאן לבד, עם הגרסה האחרונה והמשוב עליה. אפשר גם להוסיף קובץ או קישור.</p>
      </header>
      <BusinessDocs listPath="/me/business-docs" docPath="/me/business-docs" viewer="customer" sourceLink={customerDocLink} />
    </div>
  )
}
