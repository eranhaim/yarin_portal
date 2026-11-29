import { useId } from 'react'

/**
 * The brand mark: a gold S, the customer's route, whose top end opens into a leaf (organic growth), on a dark tile.
 * The same drawing is public/favicon.svg. Gradient ids are unique per copy, so a hidden copy never breaks a visible one.
 */
export function BrandMark({ className, size }: { className?: string; size?: number }) {
  const id = useId().replace(/:/g, '')
  const tile = `bm-tile-${id}`
  const gold = `bm-gold-${id}`
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={tile} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2b303b" />
          <stop offset="1" stopColor="#0e1116" />
        </linearGradient>
        <linearGradient id={gold} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#df9426" />
          <stop offset=".55" stopColor="#f5c058" />
          <stop offset="1" stopColor="#ffe6a8" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill={`url(#${tile})`} />
      <rect x=".75" y=".75" width="46.5" height="46.5" rx="13.25" fill="none" stroke="#f4b745" strokeOpacity=".4" strokeWidth="1.5" />
      <path
        d="M11.5 37h15a6.4 6.4 0 0 0 0-12.8h-5a6.4 6.4 0 0 1 0-12.8h2.5"
        fill="none"
        stroke={`url(#${gold})`}
        strokeWidth="5.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M23.4 8.6C28 4.3 34.6 3.2 39.6 4.4 38.6 10.4 32.6 14.8 23.4 14.2z" fill={`url(#${gold})`} />
      <path d="M25 11.4c3.6-1.6 7.4-3.6 10.4-5.6" fill="none" stroke="#0e1116" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
