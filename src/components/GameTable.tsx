import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { RANKS, STARTING_CHIPS, TRADES_PER_TURN, isJoker, playableCards, rankIndex, scoreForSlot, visibleCards } from '../lib/cards'
import type { GameAction, Profile, RoomView, ScoreEvent, Seat } from '../types/game'
import { AvatarFrame } from './AvatarFrame'
import { Card } from './Card'
import { ChipStoreModal } from './ChipStoreModal'
import { DiamondSlot } from './DiamondSlot'
import { FullscreenButton } from './FullscreenButton'
import { SettingsModal } from './SettingsModal'
import { TableEnvironment } from './TableEnvironment'

type Props = {
  state: RoomView
  seat: Seat
  onAction: (action: GameAction) => void
  onUiBlockedChange?: (blocked: boolean) => void
  onLeave: () => void
  playerId: string
  profile?: Profile | null
  onProfileChange?: (profile: Profile) => void
  onLogout?: () => void
  isOnline?: boolean
  transportLabel?: string
  disconnected?: boolean
}

type Flash = { text: string; token: number }
type ChipGain = { amount: number; token: number }
type AdState = { claims: number; cooldownUntil: number }
type DragState = { cardId: string; x: number; y: number }
type PointerStart = { cardId: string; startX: number; startY: number; moved: boolean }

const fanAngle = (index: number, total: number) =>
  total <= 1 ? 0 : (index - (total - 1) / 2) * (8 / (total - 1))

function RollingChips({ value }: { value: number }) {
  return (
    <span className="chip-number">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={value}
          initial={{ y: 16, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -16, opacity: 0 }}
          transition={{ duration: 0.32 }}
          className="font-rajdhani text-lg font-bold tracking-wider text-white"
        >
          {value.toLocaleString()}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

type PlayerHudProps = {
  points: number
  status: 'WAITING' | 'PLAYING' | 'FINISHED'
  active: boolean
  variant: 'silver' | 'cyan'
  name?: string
  position: 'top-3' | 'bottom-3'
  glyphId?: string
  avatarUrl?: string
}

function PlayerHud({ points, status, active, variant, name, position, glyphId, avatarUrl }: PlayerHudProps) {
  return (
    <div className={`player-hud absolute left-3 z-20 flex items-center gap-2 sm:left-6 sm:gap-3 ${position}`}>
      <AvatarFrame variant={variant} className="h-9 w-9 sm:h-12 sm:w-12" active={active} glyphId={glyphId} avatarUrl={avatarUrl} />
      <div className="min-w-[72px] sm:min-w-[110px]">
        <p className="hud-label text-white">{points} POINTS</p>
        <p className={`hud-label mt-1 ${active ? 'is-live text-cyan-300' : 'text-white/45'}`}>{status}</p>
      </div>
      {name && <p className="font-rajdhani text-[11px] tracking-widest text-white/45 sm:text-sm">{name}</p>}
    </div>
  )
}

export function GameTable({ state, seat, onAction, onUiBlockedChange, onLeave, playerId, profile, onProfileChange, onLogout, isOnline, transportLabel, disconnected }: Props) {
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null)
  const [discardOver, setDiscardOver] = useState(false)
  const [showStore, setShowStore] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [adState, setAdState] = useState<AdState>({ claims: 0, cooldownUntil: 0 })
  const [chipGain, setChipGain] = useState<ChipGain | null>(null)
  const [chipPulse, setChipPulse] = useState(false)
  const [visibleScore, setVisibleScore] = useState<ScoreEvent | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [invalidSlot, setInvalidSlot] = useState<number | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [discardBurst, setDiscardBurst] = useState<number | null>(null)
  const [quickDraw, setQuickDraw] = useState(() => localStorage.getItem('portau.quickDraw') === 'true')
  const [selectedJoker, setSelectedJoker] = useState<string | null>(null)
  const [discardInvalid, setDiscardInvalid] = useState(false)

  const invalidTimer = useRef<number | undefined>(undefined)
  const flashTimer = useRef<number | undefined>(undefined)
  const burstTimer = useRef<number | undefined>(undefined)
  const chipTimer = useRef<number | undefined>(undefined)
  const scoreTimer = useRef<number | undefined>(undefined)
  const pointerStart = useRef<PointerStart | null>(null)
  const suppressClick = useRef(false)

  const uiBlocked = showStore || showSettings

  useEffect(() => {
    onUiBlockedChange?.(uiBlocked)
    return () => onUiBlockedChange?.(false)
  }, [uiBlocked, onUiBlockedChange])

  useEffect(() => () => {
    window.clearTimeout(invalidTimer.current)
    window.clearTimeout(flashTimer.current)
    window.clearTimeout(burstTimer.current)
    window.clearTimeout(chipTimer.current)
    window.clearTimeout(scoreTimer.current)
  }, [])

  useEffect(() => {
    if (!state.scoreEvent) {
      setVisibleScore(null)
      return
    }
    setVisibleScore(state.scoreEvent)
    window.clearTimeout(scoreTimer.current)
    scoreTimer.current = window.setTimeout(() => setVisibleScore(null), 1100)
  }, [state.scoreEvent?.token])

  const opponent = (1 - seat) as Seat
  const myTurn = state.status === 'playing' && state.turn === seat
  const opponentActive = state.status === 'playing' && state.turn === opponent
  const canAct = myTurn && !uiBlocked
  const chips = state.players[seat].chips ?? STARTING_CHIPS
  const stake = Math.max(0, Math.floor(state.bet ?? 0))
  const canRematch = chips >= stake
  const hand = visibleCards(state.players[seat].hand)
  const opponentHand = state.players[opponent].hand
  const playable = playableCards(hand, state.board)
  const fresh = state.drawnThisTurn?.[seat] ?? []
  const tradesLeft = state.tradesLeft?.[seat] ?? TRADES_PER_TURN
  const canTrade = myTurn && state.scores[seat] >= 1 && tradesLeft > 0
  const isUntradable = (cardId: string) => !canTrade || fresh.includes(cardId)
  const canTradeCard = (cardId: string) => canTrade && !fresh.includes(cardId)
  const dragCard = drag ? hand.find((card) => card.id === drag.cardId) : null
  const discardHighlighted = discardOver && canTrade

  const openSlots = RANKS.map((_, index) => index).filter((slot) => !state.board[slot])
  const bestOpenSlot = openSlots.reduce<number | null>((best, slot) => {
    if (best === null) return slot
    return scoreForSlot(state.board, slot) > scoreForSlot(state.board, best) ? slot : best
  }, null)

  const showFlash = (text: string) => {
    setFlash({ text, token: Date.now() + Math.random() })
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), 1200)
  }

  const rejectSlot = (slot: number, text: string) => {
    setInvalidSlot(slot)
    window.clearTimeout(invalidTimer.current)
    invalidTimer.current = window.setTimeout(() => setInvalidSlot(null), 500)
    showFlash(text)
  }

  const play = (cardId: string, slot: number) => {
    if (!canAct) return
    const card = hand.find((item) => item.id === cardId)
    if (!card) return
    const occupant = state.board[slot]
    if (occupant && !isJoker(occupant)) return rejectSlot(slot, 'SLOT OCCUPIED — TURN NOT SPENT')
    if (occupant && (isJoker(card) || rankIndex(card.rank) !== slot)) return rejectSlot(slot, 'NOT THE MATCHING RANK')
    if (!occupant && !isJoker(card) && rankIndex(card.rank) !== slot) return rejectSlot(slot, 'RANK MISMATCH — TURN NOT SPENT')
    onAction({ type: 'play', seat, cardId, slot })
  }

  const trade = (cardId: string) => {
    if (!canAct) return
    if (state.scores[seat] < 1) return showFlash('Need 1 point')
    if (tradesLeft <= 0) return showFlash('No trades left')
    if (fresh.includes(cardId)) return showFlash('Fresh card cannot be traded this turn')
    onAction({ type: 'trade', seat, cardId })
    setSelectedJoker(null)
    setDiscardBurst(Date.now() + Math.random())
    window.clearTimeout(burstTimer.current)
    burstTimer.current = window.setTimeout(() => setDiscardBurst(null), 650)
  }

  const tradeAll = () => {
    if (!canAct || playable.length > 0) return
    onAction({ type: 'tradeAll', seat })
    setDiscardBurst(Date.now() + Math.random())
    window.clearTimeout(burstTimer.current)
    burstTimer.current = window.setTimeout(() => setDiscardBurst(null), 650)
  }

  const grantChips = (amount: number) => {
    onAction({ type: 'addChips', seat, amount })
    const token = Date.now() + Math.random()
    setChipGain({ amount, token })
    setChipPulse(true)
    window.clearTimeout(chipTimer.current)
    chipTimer.current = window.setTimeout(() => {
      setChipGain(null)
      setChipPulse(false)
    }, 1400)
  }

  const rematchVoted = Boolean(state.rematchVotes?.[playerId])
  const requestRematch = () => {
    if (!canRematch) return showFlash("Not enough chips for this room's stake")
    onAction(isOnline ? { type: 'rematchVote', seat, playerId } : { type: 'rematch' })
  }

  const claimAd = () => {
    setAdState((prev) => ({
      claims: Math.min(prev.claims + 1, 3),
      cooldownUntil: Date.now() + 30_000,
    }))
  }

  const setQuickDrawPref = (value: boolean) => {
    setQuickDraw(value)
    localStorage.setItem('portau.quickDraw', String(value))
    setSelectedJoker(null)
  }

  useEffect(() => {
    setSelectedJoker(null)
  }, [state.turn, state.revision])

  const startPointerDrag = (event: ReactPointerEvent<HTMLDivElement>, cardId: string) => {
    if (!canAct || quickDraw || event.button !== 0) return
    pointerStart.current = { cardId, startX: event.clientX, startY: event.clientY, moved: false }
  }

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const start = pointerStart.current
      if (!start || quickDraw) return
      if (!start.moved && Math.hypot(event.clientX - start.startX, event.clientY - start.startY) < 6) return
      start.moved = true
      suppressClick.current = true
      setDrag({ cardId: start.cardId, x: event.clientX, y: event.clientY })
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slot = target?.closest('[data-slot]')
      setDragOverSlot(slot ? Number(slot.getAttribute('data-slot')) : null)
      const overDiscard = Boolean(target?.closest('[data-discard-zone]'))
      setDiscardOver(overDiscard && canTrade)
      setDiscardInvalid(overDiscard && !canTradeCard(start.cardId))
    }

    const up = (event: PointerEvent) => {
      const start = pointerStart.current
      if (!start) return
      pointerStart.current = null
      setDrag(null)
      setDragOverSlot(null)
      setDiscardOver(false)
      setDiscardInvalid(false)
      if (!start.moved || quickDraw) {
        window.setTimeout(() => { suppressClick.current = false }, 0)
        return
      }
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slot = target?.closest('[data-slot]')
      if (slot) play(start.cardId, Number(slot.getAttribute('data-slot')))
      else if (target?.closest('[data-discard-zone]')) trade(start.cardId)
      window.setTimeout(() => { suppressClick.current = false }, 0)
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [canAct, canTradeCard, hand, play, quickDraw, trade])

  return (
    <main className="table-root">
      <TableEnvironment />

      <PlayerHud
        points={state.scores[opponent]}
        status={state.status === 'finished' ? 'FINISHED' : opponentActive ? 'PLAYING' : 'WAITING'}
        active={opponentActive}
        variant="silver"
        name={state.players[opponent].name || 'AWAITING RIVAL'}
        position="top-3"
        glyphId={state.players[opponent].glyphId}
        avatarUrl={state.players[opponent].avatarUrl}
      />
      <PlayerHud
        points={state.scores[seat]}
        status={state.status === 'finished' ? 'FINISHED' : myTurn ? 'PLAYING' : 'WAITING'}
        active={myTurn}
        variant="cyan"
        position="bottom-3"
        glyphId={state.players[seat].glyphId ?? profile?.glyphId}
        avatarUrl={state.players[seat].avatarUrl ?? profile?.avatarUrl}
      />

      <div className="table-grid-compact relative z-10 mx-auto grid h-full w-full max-w-[177.78vh] grid-rows-[13%_17%_31%_25%_14%] px-[2.5%]">
        {/* Top HUD */}
        <div className="grid grid-cols-3 items-start pt-3">
          <div />
          <div className="flex flex-col items-center gap-1">
            <p className="font-rajdhani text-[11px] tracking-[0.4em] text-cyan-200/70">ROOM {state.code}</p>
            <p className="font-rajdhani text-[10px] tracking-[0.25em] text-amber-200/70">STAKE: ◇ {stake.toLocaleString()}</p>
            {stake > 0 && <p className="font-rajdhani text-[10px] tracking-[0.25em] text-cyan-200/70">POT: ◇ {(stake * 2).toLocaleString()}</p>}
            <p className={`font-chakra text-sm font-bold tracking-[0.25em] ${myTurn ? 'text-cyan-200' : 'text-white/40'}`}>
              {state.status === 'waiting' ? 'WAITING FOR RIVAL' : myTurn ? 'YOUR TURN' : 'RIVAL TURN'}
            </p>
            {quickDraw && <p className="quick-draw-indicator">QUICK DRAW ON</p>}
          </div>

          <div className="flex items-center justify-end gap-2">
            <div className="relative flex items-center">
              <button
                className={`currency-pill currency-trigger ${chipPulse ? 'is-chip-gain' : ''}`}
                onClick={() => setShowStore(true)}
                aria-label="Open chip store"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5 text-cyan-300 drop-shadow-[0_0_6px_#00d8ff]" fill="currentColor" aria-hidden="true">
                  <path d="M12 1 22 12 12 23 2 12Z" opacity="0.85" />
                  <path d="M12 5 18 12 12 19 6 12Z" fill="#0b2027" />
                </svg>
                <RollingChips value={chips} />
                <span className="chip-add-icon" aria-hidden="true">+</span>
              </button>
              <AnimatePresence>
                {chipGain && (
                  <motion.span
                    key={chipGain.token}
                    initial={{ opacity: 0, y: 10, scale: 0.8 }}
                    animate={{ opacity: 1, y: -22, scale: 1.1 }}
                    exit={{ opacity: 0, y: -40 }}
                    className="chip-gain-float"
                  >
                    +{chipGain.amount.toLocaleString()}
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            <button className="settings-button" onClick={() => setShowSettings(true)} aria-label="Open settings">⚙</button>
            <FullscreenButton />
          </div>
        </div>

        {/* Opponent hand, above the top rail. */}
        <div className="opponent-hand flex items-center justify-center gap-1">
          {opponentHand.map((card, index) => (
            <motion.div
              key={card.id}
              initial={{ y: -50, opacity: 0, rotate: 0 }}
              animate={{ y: 0, opacity: 1, rotate: (index - (opponentHand.length - 1) / 2) * 2.5 }}
              transition={{ delay: index * 0.06, type: 'spring', stiffness: 220, damping: 20 }}
              className="scale-90"
            >
              <Card card={card} small />
            </motion.div>
          ))}
        </div>

        {/* Center track */}
        <div className="relative flex items-center justify-center gap-[2px] px-1">
          {RANKS.map((label, index) => {
            const occupant = state.board[index]
            return (
              <DiamondSlot
                key={index}
                index={index}
                label={label}
                card={occupant}
                isTarget={dragOverSlot === index}
                invalid={invalidSlot === index}
                hint={occupant ? null : scoreForSlot(state.board, index)}
                stealable={Boolean(occupant && isJoker(occupant) && hand.some((card) => !isJoker(card) && rankIndex(card.rank) === index))}
                quickTarget={Boolean(quickDraw && selectedJoker && !state.board[index])}
                onClick={quickDraw && selectedJoker && !state.board[index]
                  ? () => {
                      onAction({ type: 'play', seat, cardId: selectedJoker, slot: index })
                      setSelectedJoker(null)
                    }
                  : undefined}
              />
            )
          })}
          <AnimatePresence>
            {visibleScore && (
              <div
                className="pointer-events-none absolute top-2 z-20"
                style={{ left: `${((visibleScore.slot + 0.5) / 13) * 100}%` }}
              >
                <motion.span
                  key={visibleScore.token}
                  initial={{ opacity: 0, y: 10, scale: 0.6 }}
                  animate={{ opacity: 1, y: -34, scale: 1.15 }}
                  exit={{ opacity: 0, y: -58 }}
                  className="-translate-x-1/2 font-chakra text-2xl font-bold text-cyan-200 drop-shadow-[0_0_10px_#00d8ff]"
                >
                  +{visibleScore.points}
                </motion.span>
              </div>
            )}
          </AnimatePresence>
        </div>

        {/* Player hand */}
        <div className="flex items-end justify-center pb-1">
          <AnimatePresence mode="popLayout">
            {hand.map((card, index) => {
              const targetSlot = isJoker(card) ? bestOpenSlot : rankIndex(card.rank)
              return (
                <motion.div
                  key={card.id}
                  layout
                  initial={{ opacity: 0, x: 0, y: 140, scale: 0.4, rotate: 0 }}
                  animate={{ opacity: 1, x: 0, y: isUntradable(card.id) ? 4 : 0, scale: 1, rotate: fanAngle(index, hand.length) }}
                  exit={{ opacity: 0, y: -60, scale: 0.6 }}
                  transition={{ delay: index * 0.06, type: 'spring', stiffness: 260, damping: 22 }}
                  style={{ zIndex: index }}
                  className={`hand-card ${index ? '-ml-1' : ''} ${canAct ? (quickDraw ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing') : ''}`}
                >
                  <Card
                    card={card}
                    interactive={canAct}
                    dragging={drag?.cardId === card.id}
                    fresh={fresh.includes(card.id)}
                    untradable={isUntradable(card.id)}
                    selected={selectedJoker === card.id}
                    onPointerDown={(event) => startPointerDrag(event, card.id)}
                    onClick={() => {
                      if (suppressClick.current) return
                      if (quickDraw) {
                        if (!canAct) return
                        if (isJoker(card)) {
                          setSelectedJoker(selectedJoker === card.id ? null : card.id)
                          return
                        }
                        const slot = rankIndex(card.rank)
                        if (slot < 0) return
                        const occupant = state.board[slot]
                        if (occupant && !isJoker(occupant)) {
                          if (canTradeCard(card.id)) trade(card.id)
                          else rejectSlot(slot, 'Slot already occupied')
                          return
                        }
                        play(card.id, slot)
                        setSelectedJoker(null)
                        return
                      }
                      if (targetSlot === null || targetSlot < 0) return
                      play(card.id, targetSlot)
                    }}
                  />
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>

      </div>

      {/* Bottom-right discard / trade cluster */}
      <div className="trade-cluster">
        <motion.div
          data-discard-zone="true"
          className={`discard-plaque relative ${discardHighlighted ? 'is-over' : ''} ${discardInvalid ? 'is-invalid' : ''} ${canTrade ? '' : 'is-disabled'}`}
          animate={{ scale: discardHighlighted ? 1.05 : 1, rotate: -6 }}
          transition={{ type: 'spring', stiffness: 360, damping: 22 }}
        >
          <span className="discard-plaque-text">
            {state.scores[seat] < 1 ? (
              <span>NEED 1 POINT</span>
            ) : tradesLeft <= 0 ? (
              <span>NO TRADES LEFT</span>
            ) : (
              <>
                <span>DRAG HERE TO</span>
                <span>DISCARD AND</span>
                <span>DRAW</span>
              </>
            )}
          </span>
          <AnimatePresence>
            {discardBurst && (
              <motion.span
                key={discardBurst}
                className="discard-burst"
                initial={{ opacity: 1, scale: 0.3 }}
                animate={{ opacity: 0, scale: 2.2 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.6 }}
              />
            )}
          </AnimatePresence>
        </motion.div>
        {quickDraw && selectedJoker && canTradeCard(selectedJoker) && (
          <button className="quick-trade-button" onClick={() => trade(selectedJoker)}>TRADE</button>
        )}
        <button
          className={`action-button trade-all-button ${canAct && playable.length === 0 ? 'is-ready' : ''}`}
          disabled={!canAct || playable.length > 0}
          onClick={tradeAll}
        >
          TRADE ALL {'&'} END TURN
        </button>
        {playable.length > 0 && <p className="action-caption">Requires no playable cards</p>}
        <p className="remaining-trades">Remaining trades: {tradesLeft}</p>
        <button
          className={`pass-button ${canAct && playable.length === 0 ? 'is-ready' : ''}`}
          disabled={!canAct || playable.length > 0}
          onClick={() => onAction({ type: 'pass', seat })}
        >
          PASS TURN
        </button>
      </div>

      <AnimatePresence>
        {dragCard && (
          <div className={`drag-ghost ${dragOverSlot !== null || discardHighlighted ? 'is-valid-target' : ''}`} style={{ left: drag!.x, top: drag!.y }}>
            <Card card={dragCard} className="drag-ghost-card" />
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {flash && (
          <motion.div
            key={flash.token}
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8 }}
            className="flash-toast"
            role="status"
          >
            {flash.text}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {state.status === 'finished' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 backdrop-blur-sm"
          >
            <motion.div initial={{ scale: 0.85, y: 20 }} animate={{ scale: 1, y: 0 }} className="panel-frame p-5 text-center sm:p-10">
              <p className="font-rajdhani text-xs tracking-[0.5em] text-cyan-300/70">MATCH COMPLETE</p>
              <h2 className={`mt-2 font-chakra text-3xl font-bold tracking-[0.2em] sm:text-5xl ${state.winner === seat ? 'text-cyan-200' : state.winner === null ? 'text-white' : 'text-red-300'}`}>
                {state.winner === null ? 'DRAW' : state.winner === seat ? 'VICTORY' : 'DEFEAT'}
              </h2>
              <p className="mt-3 font-rajdhani tracking-widest text-white/60">FINAL SCORE {state.scores[0]} — {state.scores[1]}</p>
              {!canRematch && <p className="mt-3 font-rajdhani text-sm text-amber-200/80">Not enough chips for this room&apos;s stake</p>}
              <button
                className="action-button mt-7 w-full"
                disabled={(isOnline && rematchVoted) || !canRematch}
                onClick={requestRematch}
              >
                {isOnline && rematchVoted ? 'WAITING FOR OPPONENT...' : 'REMATCH (SAME ROOM)'}
              </button>
              <button className="ghost-button mt-3 w-full" onClick={onLeave}>LEAVE TO LOBBY</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSettings && (
          <SettingsModal
            code={state.code}
            gameMode={state.gameMode}
            onClose={() => setShowSettings(false)}
            onLeave={onLeave}
            profile={profile}
            onProfileChange={onProfileChange}
            onLogout={onLogout}
            transportLabel={transportLabel}
            quickDraw={quickDraw}
            onQuickDrawChange={setQuickDrawPref}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showStore && (
          <ChipStoreModal
            balance={chips}
            adState={adState}
            onClose={() => setShowStore(false)}
            onGrant={grantChips}
            onAdClaimed={claimAd}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {disconnected && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-40 flex items-center justify-center bg-black/85 backdrop-blur-sm"
          >
            <motion.div initial={{ scale: 0.9, y: 16 }} animate={{ scale: 1, y: 0 }} className="panel-frame p-5 text-center sm:p-10">
              <p className="font-rajdhani text-xs tracking-[0.5em] text-red-300/80">CONNECTION LOST</p>
              <h2 className="mt-2 font-chakra text-2xl tracking-[0.2em] sm:text-4xl text-white">OPPONENT DISCONNECTED</h2>
              <p className="mt-3 font-rajdhani tracking-widest text-white/55">The other Tenno left the match.</p>
              <button className="action-button mt-7" onClick={onLeave}>RETURN TO LOBBY</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  )
}
