import { BusinessDocs } from '../../../components/docs/BusinessDocs'
import { customerDocLink } from '../../../components/docs/links'
import { BusinessTabs } from '../business/BusinessTabs'
import { LearningTabs } from './LearningTabs'

// "מסמכי העסק" (PDF task 13): everything the customer built for the business, in fixed places. The work of each lesson
// and each follow-up task comes in by itself, with the latest version and its feedback.
// The page has two doors: a tab of the learning area and a tab of the business tools ("העסק שלי" in the plan).

export function DocsPage({ area = 'learning' }: { area?: 'learning' | 'business' }) {
  return (
    <div className={`metric ${area === 'business' ? 'metric--biz' : 'metric--learn'}`}>
      {area === 'business' ? <BusinessTabs /> : <LearningTabs />}
      <header className="learn-head">
        <span className="gta-eyebrow">מסמכי העסק</span>
        <h1 className="gta-title">כל מה שבניתם לעסק, במקום אחד</h1>
        <p>כל עבודה שתגישו נכנסת לכאן לבד, עם הגרסה האחרונה והמשוב עליה. אפשר גם להוסיף קובץ או קישור.</p>
      </header>
      <BusinessDocs listPath="/me/business-docs" docPath="/me/business-docs" viewer="customer" sourceLink={customerDocLink} />
    </div>
  )
}
