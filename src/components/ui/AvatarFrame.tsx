import type { ReactNode } from 'react'

export const GLYPHS: { id: string; label: string; art: ReactNode }[] = [
  {
    id: 'lotus',
    label: 'LOTUS',
    art: <path d="M50 18 62 38 50 50 38 38Z M50 82 38 62 50 50 62 62Z M18 50 38 38 50 50 38 62Z M82 50 62 62 50 50 62 38Z" fill="currentColor" fillOpacity="0.55" stroke="currentColor" strokeWidth="1.6" />,
  },
  {
    id: 'tenno-crest',
    label: 'TENNO CREST',
    art: <g stroke="currentColor" strokeWidth="2" fill="none"><path d="M50 16 72 27 78 50 72 73 50 84 28 73 22 50 28 27Z" /><path d="M50 30 62 38 62 58 50 70 38 58 38 38Z" fill="currentColor" fillOpacity="0.35" /><path d="M50 30v40M38 38l24 24M62 38 38 62" strokeOpacity="0.5" /></g>,
  },
  {
    id: 'orokin-diamond',
    label: 'OROKIN DIAMOND',
    art: <g stroke="currentColor" strokeWidth="2" fill="none"><path d="M50 10 78 50 50 90 22 50Z" /><path d="M50 22 68 50 50 78 32 50Z" fill="currentColor" fillOpacity="0.35" /><path d="M50 34 60 50 50 66 40 50Z" fill="currentColor" /><path d="M50 10v80M22 50h56" strokeOpacity="0.45" /></g>,
  },
  {
    id: 'tau-spiral',
    label: 'TAU SPIRAL',
    art: <g stroke="currentColor" strokeWidth="3" fill="none"><path d="M50 50c0-10 14-10 14 0s-14 18-26 8S26 36 40 26s32 2 34 20" /><path d="M50 14v10M50 76v10M14 50h10M76 50h10" strokeWidth="2" strokeOpacity="0.6" /></g>,
  },
  {
    id: 'void-key',
    label: 'VOID KEY',
    art: <g stroke="currentColor" strokeWidth="2.4" fill="none"><circle cx="40" cy="38" r="14" /><circle cx="40" cy="38" r="5" fill="currentColor" fillOpacity="0.5" /><path d="M49 47 76 76M66 66l8-8M72 72l8-8" /></g>,
  },
  {
    id: 'sentient-eye',
    label: 'SENTIENT EYE',
    art: <g stroke="currentColor" strokeWidth="2.2" fill="none"><path d="M16 50c10-16 22-24 34-24s24 8 34 24c-10 16-22 24-34 24S26 66 16 50Z" /><circle cx="50" cy="50" r="12" fill="currentColor" fillOpacity="0.4" /><circle cx="50" cy="50" r="4" fill="currentColor" /></g>,
  },
  {
    id: 'dax-blade',
    label: 'DAX BLADE',
    art: <g stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round"><path d="M24 20 74 72M76 20 26 72" /><path d="M18 14 32 28M82 14 68 28M18 86 32 72M82 86 68 72" strokeOpacity="0.7" /><circle cx="50" cy="50" r="7" fill="currentColor" fillOpacity="0.5" /></g>,
  },
  {
    id: 'railjack-star',
    label: 'RAILJACK STAR',
    art: <g stroke="currentColor" strokeWidth="1.8" fill="none"><path d="M50 10 58 40 88 50 58 60 50 90 42 60 12 50 42 40Z" fill="currentColor" fillOpacity="0.35" /><path d="M50 30 58 42 72 50 58 58 50 70 42 58 28 50 42 42Z" /><path d="M50 10v80M12 50h76" strokeOpacity="0.35" /></g>,
  },
]

type Props = {
  variant: 'silver' | 'cyan'
  className?: string
  active?: boolean
  glyphId?: string
  avatarUrl?: string
  square?: boolean
}

export function AvatarFrame({ variant, className = 'h-16 w-16', active = false, glyphId, avatarUrl, square = false }: Props) {
  const cyan = variant === 'cyan'
  const bright = cyan ? '#00e5ff' : '#c0c5ce'
  const deep = cyan ? '#07505c' : '#4a5058'
  const id = cyan ? 'avatar-cyan' : 'avatar-silver'
  const glyph = GLYPHS.find((item) => item.id === glyphId)

  return (
    <svg
      viewBox="0 0 100 100"
      className={`avatar-frame ${active ? 'is-active' : ''} ${className}`}
      aria-hidden="true"
      style={{ filter: `drop-shadow(0 0 7px ${bright}66)` }}
    >
      <defs>
        <linearGradient id={`${id}-frame`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={bright} />
          <stop offset="0.5" stopColor={deep} />
          <stop offset="1" stopColor={bright} />
        </linearGradient>
        <radialGradient id={`${id}-core`} cx="0.5" cy="0.35" r="0.8">
          <stop offset="0" stopColor={cyan ? '#0d3b46' : '#2c2f36'} />
          <stop offset="1" stopColor="#05080b" />
        </radialGradient>
        <clipPath id={`${id}-clip`}><rect x="9" y="9" width="82" height="82" rx={square ? 0 : 7} /></clipPath>
      </defs>

      <rect x="2" y="2" width="96" height="96" rx={square ? 0 : 10} fill={`url(#${id}-core)`} stroke={`url(#${id}-frame)`} strokeWidth="3" />
      <path d="M8 24V8h16M76 8h16v16M92 76v16H76M24 92H8V76" fill="none" stroke={bright} strokeWidth="3" strokeLinecap="square" />
      <path d="M13 32 24 13h52l11 19v36L76 87H24L13 68Z" fill="none" stroke={bright} strokeOpacity="0.42" strokeWidth="1.4" />

      {avatarUrl ? (
        <image href={avatarUrl} x="9" y="9" width="82" height="82" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id}-clip)`} />
      ) : glyph ? (
        <g color={bright}>{glyph.art}</g>
      ) : cyan ? (
        <g>
          <path d="M50 18c-14 0-23 12-23 28 0 9 3 15 8 20l-9 17h48l-9-17c5-5 8-11 8-20 0-16-9-28-23-28Z" fill="#041016" stroke={bright} strokeWidth="1.8" />
          <path d="M34 48c2-13 8-21 16-21s14 8 16 21c-5-7-10-10-16-10s-11 3-16 10Z" fill="#123842" opacity="0.9" />
          <path d="M38 52c3-4 7-6 12-6s9 2 12 6l-3 14H41Z" fill="#020a0e" />
          <path d="M40 56h7m6 0h7" stroke="#8ff6ff" strokeWidth="3" strokeLinecap="round" />
          <path d="M43 70h14l-3 6H46Z" fill="#0b2a32" stroke={bright} strokeOpacity="0.8" strokeWidth="1.2" />
          <path d="M28 79h44" stroke={bright} strokeOpacity="0.45" strokeWidth="1.4" />
        </g>
      ) : (
        <g>
          <path d="M50 12 76 24 86 50 76 76 50 88 24 76 14 50 24 24Z" fill="#11151a" stroke={bright} strokeWidth="2.4" />
          <path d="M50 12v76M14 50h72M24 24l52 52M76 24 24 76" stroke={bright} strokeOpacity="0.28" strokeWidth="1" />
          <path d="M50 22 68 32 72 50 62 67 50 75 38 67 28 50 32 32Z" fill="#8d9aa6" opacity="0.3" />
          <path d="M50 22 68 32 50 50 32 32Z" fill="#e3eaf0" opacity="0.34" />
          <path d="M68 32 72 50 50 50Z" fill="#6c7884" opacity="0.42" />
          <path d="M72 50 62 67 50 50Z" fill="#aab8c4" opacity="0.28" />
          <path d="M50 50 62 67 50 75 38 67Z" fill="#d8e2ea" opacity="0.24" />
          <path d="M50 50 38 67 28 50Z" fill="#727e89" opacity="0.38" />
          <path d="M28 50 32 32 50 50Z" fill="#c6d2dc" opacity="0.3" />
          <path d="M50 34 58 50 50 66 42 50Z" fill="none" stroke="#f4f8fb" strokeOpacity="0.7" strokeWidth="1.4" />
        </g>
      )}

      {!square && <circle className="avatar-ring" cx="50" cy="50" r="45" fill="none" stroke="#00e5ff" strokeWidth="2" strokeOpacity="0.55" />}
    </svg>
  )
}
