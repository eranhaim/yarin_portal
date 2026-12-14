import { Link } from 'react-router'
import { Icon } from '../../../../components/Icon'
import './research.css'

/**
 * In the avatar and research lessons: the way to "אווטאר ומחקר", where calls are recorded and their findings go
 * straight into the avatar's categories (so the interview table of the worksheet does not have to be filled by hand).
 */
export function ResearchLink() {
  return (
    <aside className="rs-link" aria-label="אווטאר ומחקר">
      <Icon name="mic" size={22} />
      <span className="rs-link__text">
        <b>שיחות המחקר מתועדות במקום אחד</b>
        <small>הקליטו שיחה, העלו הקלטה או הדביקו תמלול. הממצאים נכנסים ישר לקטגוריות של האווטאר, בלי למלא טבלה נוספת. שם תמצאו גם מה לשאול בכל קטגוריה ואיך משיגים שיחות.</small>
      </span>
      <Link className="btn btn--sm btn--ghost-light" to="/business/research">
        לאווטאר ולמחקר <Icon name="arrowLeft" size={15} />
      </Link>
    </aside>
  )
}
