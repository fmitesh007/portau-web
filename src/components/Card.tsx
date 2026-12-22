import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { isHiddenCard, isJoker } from '../lib/cards'
import type { Card as CardType, CardView } from '../types/game'
import { SuitIcon } from './SuitIcon'

type Props = {
  card: CardView
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void
  onClick?: () => void
  selected?: boolean
  small?: boolean
  interactive?: boolean
  dragging?: boolean
  fresh?: boolean
  tradeCue?: boolean
  className?: string
  style?: CSSProperties
}

export function CardBack({ small, className = '', style, id }: { small?: boolean; className?: string; style?: CSSProperties; id?: string }) {
  return (
    <div
      style={style}
      data-card-id={id}
      data-hidden="true"
      aria-hidden="true"
      className={`card-back relative shrink-0 select-none ${small ? 'h-[86px] w-[60px]' : 'h-[102px] w-[72px]'} ${className}`}
    >
      <span className="card-back-corner card-back-corner-tl" aria-hidden="true" />
      <span className="card-back-corner card-back-corner-br" aria-hidden="true" />
      <svg viewBox="0 0 72 100" className="card-back-emblem" fill="none" aria-hidden="true">
        <path d="M36 14 60 50 36 86 12 50Z" stroke="#00d8ff" strokeWidth="2" opacity="0.9" />
        <path d="M36 23 52 50 36 77 20 50Z" stroke="#7ff0ff" strokeWidth="1" opacity="0.75" />
        <path d="M36 32 43 44 56 46 46 55 49 68 36 61 23 68 26 55 16 46 29 44Z" fill="#00e5ff" opacity="0.85" />
        <path d="M36 39 40 47 48 48 42 54 44 62 36 58 28 62 30 54 24 48 32 47Z" fill="#ffbe5c" />
      </svg>
      <span className="card-sheen" aria-hidden="true" />
    </div>
  )
}

export function Card({ card, onPointerDown, onClick, selected, small, interactive, dragging, fresh, tradeCue, className = '', style }: Props) {
  if (isHiddenCard(card)) return <CardBack small={small} className={className} style={style} id={card.id} />

  const joker = isJoker(card)
  const suit = (card as CardType).suit
  const rank = (card as CardType).rank
  const tone = joker ? 'text-[#8ff6ff]' : suit === 'sun' || suit === 'moon' ? 'text-[#e25a45]' : 'text-[#4ba5a3]'
  const corner = small ? 'text-[10px]' : 'text-[13px]'
  const pip = small ? 'h-3 w-3' : 'h-4 w-4'
  const label = joker ? 'JKR' : rank

  return (
    <div
      onPointerDown={onPointerDown}
      onClick={onClick}
      style={style}
      data-card-id={card.id}
      data-joker={joker ? 'true' : undefined}
      data-fresh={fresh ? 'true' : undefined}
      title={fresh ? 'Freshly drawn — cannot trade again this turn' : undefined}
      className={`card-face relative shrink-0 select-none ${small ? 'h-[86px] w-[60px]' : 'h-[102px] w-[72px]'} ${interactive ? 'is-interactive' : ''} ${selected ? 'ring-2 ring-cyan-200' : ''} ${dragging ? 'is-drag-source' : ''} ${fresh ? 'is-fresh' : ''} ${className}`}
    >
      <span className="card-edge" aria-hidden="true" />
      <div className="card-corner card-corner-tl">
        <span className={`${corner} font-bold leading-[0.85] text-[#3a251a]`}>{label}</span>
        {joker ? <span className="joker-star leading-none">★</span> : <SuitIcon suit={suit} className={`${pip} ${tone}`} />}
      </div>
      <div className="absolute inset-0 flex items-center justify-center">
        {joker ? (
          <div className={`joker-emblem flex items-center justify-center ${tone}`}>
            <svg viewBox="0 0 60 60" className={small ? 'h-9 w-9' : 'h-11 w-11'} fill="none" aria-hidden="true">
              <path d="M30 3 52 30 30 57 8 30Z" stroke="#00d8ff" strokeWidth="2.2" />
              <path d="M30 11 44 30 30 49 16 30Z" stroke="#ffbe5c" strokeWidth="1.2" opacity="0.9" />
              <path d="m30 18 3.6 7.3 8 1.2-5.8 5.7 1.4 8-7.2-3.8-7.2 3.8 1.4-8-5.8-5.7 8-1.2Z" fill="#ffbe5c" />
            </svg>
          </div>
        ) : (
          <SuitIcon suit={suit} className={`${small ? 'h-11 w-11' : 'h-[58px] w-[58px]'} ${tone} drop-shadow-[0_1px_0_rgba(255,255,255,0.5)]`} />
        )}
      </div>
      <div className="card-corner card-corner-br">
        <span className={`${corner} font-bold leading-[0.85] text-[#3a251a]`}>{label}</span>
        {joker ? <span className="joker-star leading-none">★</span> : <SuitIcon suit={suit} className={`${pip} ${tone}`} />}
      </div>
      <span className="card-sheen" aria-hidden="true" />
      {fresh && (
        <span className="card-fresh-badge" aria-hidden="true">
          NEW
          <svg viewBox="0 0 16 16" className="h-2.5 w-2.5" fill="currentColor">
            <path d="M4 7V5a4 4 0 0 1 8 0v2h1a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h1Zm2 0h4V5a2 2 0 0 0-4 0v2Z" />
          </svg>
        </span>
      )}
      {tradeCue && <span className="card-trade-cue" aria-hidden="true">{fresh ? 'LOCKED' : 'TRADABLE'}</span>}
    </div>
  )
}
