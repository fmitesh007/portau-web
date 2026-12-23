import type { Suit } from '../../types/game'

type Props = { suit: Suit; className?: string }

export function SuitIcon({ suit, className = 'h-8 w-8' }: Props) {
  if (suit === 'sun') {
    return (
      <svg viewBox="0 0 100 100" className={className} aria-hidden="true" fill="currentColor">
        <path d="M50 2 57 26 76 11 70 35 97 34 74 50 97 66 70 65 76 89 57 74 50 98 43 74 24 89 30 65 3 66 26 50 3 34 30 35 24 11 43 26Z" />
        <circle cx="50" cy="50" r="14" fill="#f3e6ce" />
        <circle cx="50" cy="50" r="10" fill="none" stroke="currentColor" strokeWidth="2.6" />
        <circle cx="50" cy="50" r="3" fill="currentColor" />
      </svg>
    )
  }

  if (suit === 'moon') {
    return (
      <svg viewBox="0 0 100 100" className={className} aria-hidden="true" fill="currentColor">
        <path d="M67 7A45 45 0 1 0 67 93 36 36 0 1 1 67 7Z" />
        <path d="M47 20a28 28 0 0 0 0 60 34 34 0 0 1 0-60Z" fill="#f3e6ce" opacity="0.45" />
        <circle cx="35" cy="38" r="3.4" fill="#f3e6ce" opacity="0.7" />
        <circle cx="30" cy="57" r="2.2" fill="#f3e6ce" opacity="0.55" />
      </svg>
    )
  }

  if (suit === 'bloom') {
    const leaves = Array.from({ length: 7 }, (_, index) => -60 + index * 20)
    return (
      <svg viewBox="0 0 100 100" className={className} aria-hidden="true" fill="currentColor">
        <path d="M46 96h8V64h-8z" />
        {leaves.map((angle) => (
          <path
            key={angle}
            d="M50 84C41 63 40 39 50 14c10 25 9 49 0 70Z"
            transform={`rotate(${angle} 50 84)`}
            opacity={angle === 0 ? 1 : 0.82}
          />
        ))}
        <path d="M50 32c-4 12-5 28 0 42 5-14 4-30 0-42Z" fill="#f3e6ce" opacity="0.5" />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="7">
      <circle cx="50" cy="50" r="34" strokeDasharray="19 8" />
      <circle cx="50" cy="50" r="23" strokeWidth="2" opacity="0.65" />
      <path d="M50 30 63 50 50 70 37 50Z" fill="currentColor" stroke="none" />
      <path d="M50 6v11M50 83v11M6 50h11M83 50h11" strokeWidth="5" />
    </svg>
  )
}
