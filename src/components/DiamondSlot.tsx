import { AnimatePresence, motion } from 'framer-motion'
import type { Card as CardType } from '../types/game'
import { Card } from './Card'

type Props = {
  index: number
  label: string
  card: CardType | null
  isTarget: boolean
  invalid: boolean
  hint: number | null
  stealable: boolean
}

export function DiamondSlot({ index, label, card, isTarget, invalid, hint, stealable }: Props) {
  const hintClass = card || !hint ? '' : `is-hint-${hint}`

  return (
    <motion.div
      animate={{ scale: isTarget ? 1.09 : 1, x: invalid ? [0, -7, 6, -4, 3, 0] : 0 }}
      transition={{ scale: { type: 'spring', stiffness: 420, damping: 22 }, x: { duration: 0.42 } }}
      className={`blade relative h-[148px] min-w-0 max-w-[84px] flex-1 ${isTarget ? 'is-target' : ''} ${invalid ? 'is-invalid' : ''} ${card ? 'is-occupied' : ''} ${hintClass} ${stealable ? 'is-stealable' : ''}`}
      data-slot={index}
    >
      <svg viewBox="0 0 88 152" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
        <defs>
          <linearGradient id={`blade-armor-${index}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0a151a" />
            <stop offset="0.52" stopColor="#1d323b" />
            <stop offset="1" stopColor="#091116" />
          </linearGradient>
          <linearGradient id={`blade-cavity-${index}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0d2730" />
            <stop offset="0.5" stopColor="#061218" />
            <stop offset="1" stopColor="#12303a" />
          </linearGradient>
          <filter id={`blade-glow-${index}`} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <polygon points="44,2 84,76 44,150 4,76" fill={`url(#blade-armor-${index})`} stroke="#31525d" strokeWidth="2" />
        <polygon points="44,2 4,76 44,150 44,132 18,76 44,20" fill="#050d11" opacity="0.72" />
        <polygon points="44,2 84,76 44,150 44,132 70,76 44,20" fill="#3c5d68" opacity="0.4" />
        <polygon points="44,13 75,76 44,139 13,76" fill={`url(#blade-cavity-${index})`} stroke="#0a1d24" strokeWidth="1.5" />
        <g className="blade-pulse" filter={`url(#blade-glow-${index})`}>
          <polygon points="44,13 75,76 44,139 13,76" fill="none" stroke="#1ae6ff" strokeWidth="2.2" opacity="0.9" />
          <polygon points="44,19 69,76 44,133 19,76" fill="none" stroke="#7ff0ff" strokeWidth="0.9" opacity="0.65" />
        </g>
        <polygon points="44,13 75,76 44,76" fill="#bff6ff" opacity="0.07" />
        <path d="M44 2 40 12h8ZM44 150l-4-10h8Z" fill="#ff6e5c" opacity="0.55" />
      </svg>

      <AnimatePresence>
        {card && (
          <motion.div
            key={`wave-${card.id}`}
            className="slot-shockwave"
            initial={{ opacity: 0.9, scale: 0.25 }}
            animate={{ opacity: 0, scale: 2.4 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.7, ease: 'easeOut' }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence mode="popLayout">
        {card ? (
          <motion.div
            key={card.id}
            initial={{ opacity: 0, scale: 0.45, y: -44, rotateY: 180 }}
            animate={{ opacity: 1, scale: 1, y: 0, rotateY: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
            style={{ transformPerspective: 600 }}
            className="absolute inset-0 flex items-center justify-center"
          >
            <Card card={card} small className="slot-card drop-shadow-[0_10px_14px_rgba(0,0,0,0.9)]" />
          </motion.div>
        ) : (
          <motion.span
            key="label"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.5 }}
            className="blade-label absolute inset-0 flex items-center justify-center font-cinzel text-[27px] font-bold leading-none tracking-tight"
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {stealable && (
          <motion.span
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="steal-badge"
          >
            STEAL
          </motion.span>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
