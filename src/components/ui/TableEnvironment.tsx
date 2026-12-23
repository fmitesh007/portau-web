const rails = [
  {
    id: 'top',
    hull: 'M-60 232 C 420 372, 1500 372, 1980 232',
    armor: 'M-60 226 C 420 366, 1500 366, 1980 226',
    spec: 'M-60 198 C 420 338, 1500 338, 1980 198',
    energy: 'M-60 268 C 420 408, 1500 408, 1980 268',
  },
  {
    id: 'bottom',
    hull: 'M-60 840 C 420 700, 1500 700, 1980 840',
    armor: 'M-60 846 C 420 706, 1500 706, 1980 846',
    spec: 'M-60 874 C 420 734, 1500 734, 1980 874',
    energy: 'M-60 812 C 420 672, 1500 672, 1980 812',
  },
]

const rightTendrils = [
  'M-300 210 C-180 170 -120 70 -50 10 C20 -55 110 -35 180 -140',
  'M-280 120 C-150 130 -95 25 -20 -40 C55 -105 140 -110 205 -55',
  'M-250 -40 C-140 -10 -75 -85 -10 -110 C60 -135 135 -95 190 -170',
  'M-180 230 C-90 175 -40 100 30 55 C95 15 160 25 225 -30',
]

const leftTendrils = [
  'M-220 -170 C-110 -120 -80 -30 -10 20 C60 70 120 50 180 130',
  'M-260 -40 C-140 -20 -100 70 -20 100 C55 128 110 100 175 180',
  'M-200 130 C-100 90 -60 170 20 190 C80 205 130 180 190 250',
]

export function TableEnvironment() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <div className="void-bg absolute inset-0" />
      <svg viewBox="0 0 1920 1080" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id="env-rail-armor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#4f0f0c" />
            <stop offset="0.45" stopColor="#c92a1e" />
            <stop offset="1" stopColor="#5e100e" />
          </linearGradient>
          <linearGradient id="env-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#6d3d18" />
            <stop offset="0.45" stopColor="#b87b3a" />
            <stop offset="1" stopColor="#3b2210" />
          </linearGradient>
          <filter id="env-rail-bloom" x="-20%" y="-200%" width="140%" height="500%">
            <feGaussianBlur stdDeviation="12" />
          </filter>
          <filter id="env-tendril-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="6" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        {/* Engraved astrolabe under the table. */}
        <g transform="translate(960 540)" fill="none" stroke="#7fe6f2" opacity="0.12">
          <circle r="410" strokeWidth="1.5" />
          <circle r="330" strokeWidth="1" strokeDasharray="8 14" />
          <circle r="250" strokeWidth="1.5" />
          <circle r="170" strokeWidth="1" strokeDasharray="3 11" />
          <circle r="92" strokeWidth="1" />
          {Array.from({ length: 36 }, (_, index) => index * 10).map((angle) => (
            <line key={angle} x1="0" y1="-368" x2="0" y2={angle % 30 === 0 ? -398 : -384} transform={`rotate(${angle})`} strokeWidth={angle % 30 === 0 ? 2 : 1} />
          ))}
          <path d="M0-250 42-150 0-78-42-150Z M250 0 150 42 78 0 150-42Z M0 250-42 150 0 78 42 150Z M-250 0-150-42-78 0-150 42Z" strokeWidth="2" />
          <path d="M-180-180 180 180 M180-180-180 180" strokeWidth="0.8" strokeDasharray="4 18" />
        </g>

        {/* Left ember tendrils. */}
        <g transform="translate(300 540)" fill="none" strokeLinecap="round" opacity="0.3" filter="url(#env-tendril-glow)">
          {leftTendrils.map((d, index) => (
            <path key={`left-${index}`} d={d} stroke={index % 2 ? '#e25a45' : '#8c2218'} strokeWidth={16 - index * 3} />
          ))}
          {leftTendrils.map((d, index) => (
            <path key={`left-core-${index}`} d={d} stroke="#ff9b67" strokeWidth="3" opacity="0.65" />
          ))}
        </g>

        {/* Right biomechanical gold-and-blue sculpture. */}
        <g transform="translate(1560 540)" fill="none" strokeLinecap="round" filter="url(#env-tendril-glow)">
          {rightTendrils.map((d, index) => (
            <path key={`right-${index}`} d={d} stroke="url(#env-gold)" strokeWidth={22 - index * 3} opacity={0.9 - index * 0.07} />
          ))}
          {rightTendrils.map((d, index) => (
            <path key={`right-core-${index}`} d={d} stroke="#1fa8ff" strokeWidth={5 - index * 0.5} opacity="0.95" />
          ))}
          <circle cx="-20" cy="-30" r="54" stroke="url(#env-gold)" strokeWidth="12" />
          <circle cx="-20" cy="-30" r="34" stroke="#1fa8ff" strokeWidth="5" />
          <circle cx="-20" cy="-30" r="12" fill="#8ee9ff" stroke="none" />
        </g>

        {/* Sculpted crimson rails with flowing energy conduits. */}
        {rails.map((rail) => (
          <g key={rail.id}>
            <path d={rail.hull} stroke="#180404" strokeWidth="78" fill="none" opacity="0.95" transform="translate(0 8)" />
            <path d={rail.armor} stroke="url(#env-rail-armor)" strokeWidth="58" fill="none" strokeLinecap="round" />
            <path d={rail.armor} stroke="#1a0404" strokeWidth="58" fill="none" strokeDasharray="3 138" opacity="0.75" />
            <path d={rail.spec} stroke="#ff6e5c" strokeWidth="3" fill="none" opacity="0.85" />
            <path d={rail.energy} stroke="#008cff" strokeWidth="20" fill="none" className="energy-conduit" filter="url(#env-rail-bloom)" opacity="0.8" />
            <path d={rail.energy} stroke="#00f5ff" strokeWidth="6" fill="none" className="energy-conduit" />
            <path d={rail.energy} stroke="#eaffff" strokeWidth="8" fill="none" className="energy-pulse" strokeLinecap="round" />
          </g>
        ))}
      </svg>
      <div className="table-grain absolute inset-0" />
      <div className="table-vignette absolute inset-0" />
    </div>
  )
}
