import { BrandMark } from './BrandMark'

/** The site wordmark: the same mark as in the customers' top bar. */
export function Logo({ light = false, subtitle }: { light?: boolean; subtitle?: string }) {
  return (
    <span className={`logo${light ? ' logo--light' : ''}`}>
      <BrandMark className="logo__mark" />
      <span className="logo__text">
        סקיל אורגני
        <small>{subtitle ?? 'פלטפורמה לליווי עסקי'}</small>
      </span>
    </span>
  )
}
