import type { Card, CardView, ChatMessage, GameAction, GameMode, HiddenCard, NormalRank, PlayerCount, PlayerState, PlayerView, RoomState, RoomView, Seat, Spectator, Suit } from '../../types/game'

export const RANKS: NormalRank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
export const SUITS: Suit[] = ['sun', 'moon', 'bloom', 'core']

export const STARTING_CHIPS = 100_000
export const TRADES_PER_TURN = 4
export const MAX_CHAT_MESSAGES = 40

export const clampBet = (bet: number, chips: number): number => Math.max(0, Math.min(Math.floor(bet) || 0, chips))

// Both players' preferred stakes must agree; randomise a disagreement, then clamp to what both can cover.
export function reconcileBet(prefA: number, chipsA: number, prefB: number, chipsB: number): number {
  const maxAffordable = Math.max(0, Math.min(Math.floor(chipsA), Math.floor(chipsB)))
  const a = Math.max(0, Math.min(Math.floor(prefA) || 0, maxAffordable))
  const b = Math.max(0, Math.min(Math.floor(prefB) || 0, maxAffordable))
  if (a === b) return a
  const choices = [a, b]
  const picked = choices[Math.floor(Math.random() * choices.length)]
  return Math.max(0, Math.min(picked, maxAffordable))
}

// Clamp the room stake to what every seated player can cover.
export function reconcileBetMulti(seats: Pick<PlayerState, 'chips'>[], preferredBet: number): number {
  if (!seats.length) return 0
  const maxAffordable = Math.max(0, Math.min(...seats.map((seat) => Math.max(0, Math.floor(seat.chips) || 0))))
  return clampBet(preferredBet, maxAffordable)
}

export const rankIndex = (rank: Card['rank']): number => (rank === 'JOKER' ? -1 : RANKS.indexOf(rank))
export const isHiddenCard = (card: CardView): card is HiddenCard => card.hidden === true
export const isJoker = (card: CardView): boolean => !isHiddenCard(card) && (card.joker === true || card.rank === 'JOKER')
export const visibleCards = (hand: CardView[]): Card[] => hand.filter((card): card is Card => !isHiddenCard(card))

const maskedHand = (hand: CardView[]): HiddenCard[] => hand.map((_, index) => ({ id: `hidden-${index}`, hidden: true }))

// Prototype redaction: move this to a Supabase RPC/Edge Function for server-side anti-cheat.
export function toRoomView(state: RoomState, viewer: Seat | 'spectator'): RoomView {
  const spectatorMode = viewer === 'spectator'
  const count = state.players.length
  const players = state.players.map((player, index): PlayerView => {
    const hide = state.gameMode === 'blind_hand' && (spectatorMode || index !== viewer)
    return { ...player, hand: hide ? maskedHand(player.hand) : [...player.hand] }
  })
  return { ...state, players, spectatorMode }
}

export function appendChat(state: RoomState, msg: ChatMessage): RoomState {
  // Chat is transport-only; never bump the game revision or write a row per message.
  return { ...state, chat: [...(state.chat ?? []), msg].slice(-MAX_CHAT_MESSAGES) }
}

export function shuffle<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export function createDeck(): Card[] {
  const deck: Card[] = []
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ id: `${suit}-${rank}`, rank, suit })
  for (const suit of SUITS) deck.push({ id: `joker-${suit}`, rank: 'JOKER', suit, joker: true })
  return shuffle(deck)
}

export function makeCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  return Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

function drawOne(state: RoomState, seat: Seat): Card | null {
  const card = state.deck.pop() ?? null
  if (card && state.players[seat]) state.players[seat].hand.push(card)
  return card
}

export function createRoom(
  code: string,
  names: string[],
  gameMode: GameMode = 'standard',
  chips: number[] = [],
  isPublic = false,
  bet = 0,
  playerCount: PlayerCount = 2,
  turnLimitSec = 45,
): RoomState {
  const count = Math.max(2, Math.min(4, playerCount)) as PlayerCount
  const limit = Number.isFinite(turnLimitSec) ? Math.max(0, Math.floor(turnLimitSec)) : 45
  const deck = createDeck()
  // Jokers cannot open the board; deal another normal card instead.
  const openingIndex = deck.findIndex((card) => !isJoker(card))
  const opening = deck.splice(openingIndex >= 0 ? openingIndex : 0, 1)[0]
  const board: (Card | null)[] = Array<Card | null>(13).fill(null)
  board[rankIndex(opening.rank)] = opening

  const players: PlayerState[] = Array.from({ length: count }, (_, seat) => ({
    name: names[seat] ?? '',
    hand: deck.splice(0, 4),
    chips: Math.max(0, Math.floor(chips[seat] ?? STARTING_CHIPS)),
  }))

  return {
    code,
    gameMode,
    isPublic,
    bet: Math.max(0, Math.floor(bet)),
    chipsSettled: false,
    playerCount: count,
    players,
    spectators: [],
    board,
    deck,
    discardPile: [],
    scores: Array<number>(count).fill(0),
    draws: Array<number>(count).fill(TRADES_PER_TURN),
    drawnThisTurn: Array.from({ length: count }, () => []),
    turn: 0,
    turnStartedAt: Date.now(),
    turnLimitSec: limit,
    status: players.every((player) => player.name) ? 'playing' : 'waiting',
    ready: Array.from({ length: count }, () => false),
    startedByHost: false,
    winner: null,
    revision: 1,
    scoreEvent: null,
    rematchVotes: {},
  }
}

function resetMatch(state: RoomState): RoomState {
  const count = (state.playerCount ?? state.players.length) as PlayerCount
  const fresh = createRoom(
    state.code,
    state.players.map((player) => player.name),
    state.gameMode ?? 'standard',
    state.players.map((player) => player.chips),
    state.isPublic,
    state.bet ?? 0,
    count,
    state.turnLimitSec,
  )
  state.players.forEach((old, seat) => {
    const next = fresh.players[seat]
    if (!next) return
    next.profileId = old.profileId
    next.glyphId = old.glyphId
    next.avatarUrl = old.avatarUrl
    next.isBot = old.isBot
  })
  fresh.spectators = [...(state.spectators ?? [])]
  fresh.chat = [...(state.chat ?? [])]
  fresh.revision = Math.max(fresh.revision, (state.revision ?? 0) + 1)
  return fresh
}

function voteKey(state: RoomState, seat: Seat): string {
  return `${state.players[seat].profileId ?? 'guest'}:${seat}`
}

// 2 when not between two cards, 4 at unequal distances, 7 when centred.
export function scoreForSlot(board: (Card | null)[], slot: number): number {
  let left = slot - 1
  let right = slot + 1
  while (left >= 0 && board[left] === null) left--
  while (right < board.length && board[right] === null) right++
  if (left < 0 || right >= board.length) return 2
  return slot - left === right - slot ? 7 : 4
}

export function playableCards(hand: CardView[], board: (Card | null)[]): Card[] {
  return hand.filter((card): card is Card => {
    if (isHiddenCard(card)) return false
    if (isJoker(card)) return true
    const slot = rankIndex(card.rank)
    if (slot < 0) return false
    const occupant = board[slot]
    return !occupant || isJoker(occupant)
  })
}

export function hasPlayableCard(state: RoomState, seat: Seat): boolean {
  const hand = state.players[seat]?.hand ?? []
  const hasOpenSlot = state.board.some((slot) => !slot)
  return hand.some((card) => {
    if (isHiddenCard(card)) return false
    if (isJoker(card)) return hasOpenSlot
    const slot = rankIndex(card.rank)
    if (slot < 0) return false
    const occupant = state.board[slot]
    return !occupant || isJoker(occupant)
  })
}

export function canPlayerTradeAny(state: RoomState, seat: Seat): boolean {
  const hand = state.players[seat]?.hand ?? []
  const draws = state.draws?.[seat] ?? TRADES_PER_TURN
  const fresh = state.drawnThisTurn?.[seat] ?? []
  return (state.scores[seat] ?? 0) >= 1 && draws > 0 && hand.some((card) => !fresh.includes(card.id))
}

function clone(state: RoomState): RoomState {
  const count = state.players.length
  return {
    ...state,
    players: state.players.map((player) => ({ ...player, hand: [...player.hand] })),
    spectators: [...(state.spectators ?? [])],
    board: [...state.board],
    deck: [...state.deck],
    discardPile: [...(state.discardPile ?? [])],
    scores: [...state.scores],
    draws: Array.from({ length: count }, (_, seat) => state.draws?.[seat] ?? TRADES_PER_TURN),
    drawnThisTurn: Array.from({ length: count }, (_, seat) => [...(state.drawnThisTurn?.[seat] ?? [])]),
    ready: state.ready ? [...state.ready] : undefined,
    rematchVotes: { ...(state.rematchVotes ?? {}) },
    chat: state.chat ? [...state.chat] : undefined,
  }
}

function endTurn(next: RoomState, seat: Seat): void {
  const count = next.players.length
  next.turn = ((seat + 1) % count) as Seat
  next.turnStartedAt = Date.now()
  next.draws[next.turn] = TRADES_PER_TURN
  next.drawnThisTurn[next.turn] = []
}

// Settle the pot exactly once: single winner takes bets from all losers; ties return stakes.
function settleMatch(state: RoomState): void {
  if (state.status !== 'finished' || state.chipsSettled) return
  state.chipsSettled = true
  const bet = Math.max(0, Math.floor(state.bet ?? 0))
  if (!bet || state.winner === null) return
  let pot = 0
  state.players.forEach((player, seat) => {
    if (seat === state.winner) return
    const paid = Math.min(player.chips, bet)
    player.chips -= paid
    pot += paid
  })
  state.players[state.winner].chips += pot
}

function finishIfDone(state: RoomState): void {
  if (!state.board.every(Boolean) && state.deck.length > 0) return
  state.status = 'finished'
  const top = Math.max(...state.scores)
  const winningSeats = state.scores.reduce<Seat[]>((seats, score, index) => {
    if (score === top) seats.push(index as Seat)
    return seats
  }, [])
  state.winningSeats = winningSeats
  state.winner = winningSeats.length === 1 ? winningSeats[0] : null
  settleMatch(state)
}

export function applyAction(state: RoomState, action: GameAction): RoomState {
  const bet = Math.max(0, Math.floor(state.bet ?? 0))
  const seats = state.players.map((_, seat) => seat as Seat)

  if (action.type === 'rematch') {
    if (!state.players.every((player) => player.chips >= bet)) return state
    return resetMatch(state)
  }

  if (action.type === 'rematchVote') {
    if (state.status !== 'finished' || !state.players[action.seat] || state.players[action.seat].chips < bet) return state
    const next = clone(state)
    next.rematchVotes = {
      ...(state.rematchVotes ?? {}),
      [action.playerId]: true,
      [voteKey(state, action.seat)]: true,
    }
    next.revision++
    // Bots always accept a rematch once every human has voted, provided every seat can cover the stake.
    const canCover = seats.every((seat) => next.players[seat].chips >= bet)
    const allVoted = seats.every((seat) => next.players[seat].isBot || next.rematchVotes![voteKey(state, seat)])
    return canCover && allVoted ? resetMatch(next) : next
  }

  if (action.type === 'forfeit') {
    if (state.status !== 'playing' || !state.players[action.seat]) return state
    const next = clone(state)
    next.status = 'finished'
    next.forfeitedBy = action.seat
    const remaining = seats.filter((seat) => seat !== action.seat)
    const top = Math.max(...remaining.map((seat) => state.scores[seat] ?? 0))
    const winners = remaining.filter((seat) => (state.scores[seat] ?? 0) === top)
    // A leaver forfeits the pot: pick the top remaining seat as winner so stake is settled.
    next.winner = winners[0] ?? null
    next.winningSeats = next.winner === null ? undefined : [next.winner]
    next.rematchVotes = {}
    next.revision++
    settleMatch(next)
    return next
  }

  if (action.type === 'joinSpectator') {
    const spectator = action.spectator
    if (!spectator?.id || (state.spectators ?? []).some((item) => item.id === spectator.id)) return state
    const next = clone(state)
    next.spectators.push(spectator)
    next.revision++
    return next
  }

  if (action.type === 'leaveSpectator') {
    if (!(state.spectators ?? []).some((item) => item.id === action.id)) return state
    const next = clone(state)
    next.spectators = next.spectators.filter((item) => item.id !== action.id)
    next.revision++
    return next
  }

  if (action.type === 'kickPlayer') {
    if (state.status !== 'waiting' || action.seat !== 0 || !state.players[0]?.name) return state
    const target = state.players[action.target]
    if (action.target === 0 || !target || !target.name || target.isBot) return state
    const next = clone(state)
    Object.assign(next.players[action.target], {
      name: '',
      profileId: undefined,
      glyphId: undefined,
      avatarUrl: undefined,
      isBot: false,
      chips: Math.max(STARTING_CHIPS, bet),
    })
    next.ready = Array.from({ length: next.players.length }, (_, index) => next.ready?.[index] ?? false)
    next.ready[action.target] = false
    next.revision++
    return next
  }

  if (action.type === 'kickSpectator') {
    if (state.status !== 'waiting' || action.seat !== 0 || !state.players[0]?.name) return state
    if (!(state.spectators ?? []).some((item) => item.id === action.id)) return state
    const next = clone(state)
    next.spectators = next.spectators.filter((item) => item.id !== action.id)
    next.revision++
    return next
  }

  if (action.type === 'setReady') {
    if (state.status !== 'waiting') return state
    const seat = action.seat
    const player = state.players[seat]
    // Host seat 0 does not ready up; bots and empty seats cannot toggle readiness.
    if (seat === 0 || !player || !player.name || player.isBot) return state
    const next = clone(state)
    next.ready = Array.from({ length: next.players.length }, (_, index) => next.ready?.[index] ?? false)
    next.ready[seat] = Boolean(action.ready)
    next.revision++
    return next
  }

  if (action.type === 'startMatch') {
    if (state.status !== 'waiting' || action.seat !== 0 || !state.players[0]?.name) return state
    const next = clone(state)
    next.ready = Array.from({ length: next.players.length }, (_, index) => next.ready?.[index] ?? false)
    if (action.fillWithBots) {
      next.players.forEach((player, seat) => {
        if (player.name) return
        Object.assign(player, {
          name: 'CEPHALON HONRA',
          isBot: true,
          profileId: undefined,
          glyphId: undefined,
          avatarUrl: undefined,
        })
        next.ready![seat] = true
      })
    }
    const namedSeats = next.players
      .map((player, seat) => (player.name ? seat : -1))
      .filter((seat): seat is Seat => seat >= 0)
    if (namedSeats.length < 2) return state
    for (const seat of namedSeats) {
      if (seat === 0 || next.players[seat].isBot) continue
      if (!next.ready[seat]) return state
    }
    const startedPlayers = namedSeats.map((seat) => next.players[seat])
    return {
      ...next,
      playerCount: startedPlayers.length as PlayerCount,
      players: startedPlayers,
      scores: namedSeats.map((seat) => next.scores[seat] ?? 0),
      draws: namedSeats.map((seat) => next.draws?.[seat] ?? TRADES_PER_TURN),
      drawnThisTurn: namedSeats.map((seat) => [...(next.drawnThisTurn?.[seat] ?? [])]),
      turn: 0,
      turnStartedAt: Date.now(),
      status: 'playing',
      ready: [],
      startedByHost: true,
      winner: null,
      winningSeats: undefined,
      scoreEvent: null,
      rematchVotes: {},
      revision: next.revision + 1,
    }
  }

  if (action.type === 'join' || action.type === 'joinP2P') {
    const seat = action.seat
    if (!state.players[seat] || state.players[seat].name) return state
    const chips = Math.max(0, Math.floor(action.type === 'joinP2P' ? action.chips : action.chips ?? state.players[seat].chips))
    const agreed = action.type === 'joinP2P'
      ? reconcileBetMulti([...state.players.filter((p) => p.name), { chips }], action.bet ?? bet)
      : bet
    if (chips < agreed) return state
    const next = clone(state)
    next.bet = agreed
    Object.assign(next.players[seat], {
      name: action.name,
      profileId: 'profileId' in action ? action.profileId : undefined,
      glyphId: 'glyphId' in action ? action.glyphId : undefined,
      avatarUrl: 'avatarUrl' in action ? action.avatarUrl : undefined,
      chips,
      isBot: 'isBot' in action ? Boolean(action.isBot) : false,
    })
    next.ready = Array.from({ length: next.players.length }, (_, index) => next.ready?.[index] ?? false)
    next.ready[seat] = false
    // Multiplayer custom rooms wait for the host's startMatch action; joining never auto-starts.
    next.revision++
    return next
  }

  // Chip grants are economy-only: they never touch the board, trades, or turn.
  if (action.type === 'addChips' && Number.isFinite(action.amount) && action.amount > 0) {
    if (!state.players[action.seat]) return state
    const next = clone(state)
    next.players[action.seat].chips += Math.floor(action.amount)
    next.revision++
    return next
  }

  if (state.status !== 'playing' || state.turn !== action.seat || !state.players[action.seat]) return state

  if (action.type === 'pass') {
    if (playableCards(state.players[action.seat].hand, state.board).length > 0) return state
    const next = clone(state)
    endTurn(next, action.seat)
    next.revision++
    return next
  }

  if (action.type === 'timeout') {
    const next = clone(state)
    const hand = next.players[action.seat].hand
    next.discardPile = [...(next.discardPile ?? []), ...hand]
    next.players[action.seat].hand = []
    for (let i = 0; i < 4; i++) {
      if (!drawOne(next, action.seat)) break
    }
    endTurn(next, action.seat)
    next.revision++
    finishIfDone(next)
    return next
  }

  if (action.type === 'play') {
    const card = state.players[action.seat].hand.find((item) => item.id === action.cardId)
    if (!card || action.slot < 0 || action.slot > 12) return state
    const occupant = state.board[action.slot]
    if (occupant && !isJoker(occupant)) return state

    const next = clone(state)
    next.players[action.seat].hand = next.players[action.seat].hand.filter((item) => item.id !== card.id)

    if (occupant && isJoker(occupant)) {
      // Real card onto a joker slot steals the joker, scores nothing, and ends the turn.
      if (isJoker(card) || rankIndex(card.rank) !== action.slot) return state
      next.board[action.slot] = card
      next.players[action.seat].hand.push(occupant)
      next.scoreEvent = null
    } else {
      if (!isJoker(card) && rankIndex(card.rank) !== action.slot) return state
      const points = scoreForSlot(state.board, action.slot)
      next.board[action.slot] = card
      next.scores[action.seat] += points
      next.scoreEvent = { token: Date.now() + Math.random(), seat: action.seat, slot: action.slot, points }
    }

    while (next.players[action.seat].hand.length < 4) {
      if (!drawOne(next, action.seat)) break
    }
    endTurn(next, action.seat)
    next.revision++
    finishIfDone(next)
    return next
  }

  if (action.type === 'trade') {
    const draws = state.draws?.[action.seat] ?? TRADES_PER_TURN
    if (state.scores[action.seat] < 1 || draws <= 0) return state
    const fresh = state.drawnThisTurn?.[action.seat] ?? []
    const card = state.players[action.seat].hand.find((item) => item.id === action.cardId && !fresh.includes(item.id))
    if (!card) return state

    const next = clone(state)
    next.players[action.seat].hand = next.players[action.seat].hand.filter((item) => item.id !== card.id)
    next.discardPile = [...(next.discardPile ?? []), card]
    const drawn = drawOne(next, action.seat)
    if (drawn) next.drawnThisTurn![action.seat].push(drawn.id)
    next.scores[action.seat] -= 1
    next.draws[action.seat] -= 1
    // No playable card and no legal trade left: end the turn automatically instead of deadlocking.
    if (!hasPlayableCard(next, action.seat) && !canPlayerTradeAny(next, action.seat)) {
      while (next.players[action.seat].hand.length < 4) {
        if (!drawOne(next, action.seat)) break
      }
      endTurn(next, action.seat)
    }
    next.revision++
    finishIfDone(next)
    return next
  }

  if (action.type === 'tradeAll') {
    if (playableCards(state.players[action.seat].hand, state.board).length > 0) return state
    const next = clone(state)
    next.discardPile = [...(next.discardPile ?? []), ...next.players[action.seat].hand]
    next.players[action.seat].hand = []
    for (let i = 0; i < 4; i++) {
      if (!drawOne(next, action.seat)) break
    }
    endTurn(next, action.seat)
    next.revision++
    finishIfDone(next)
    return next
  }

  return state
}

export function botAction(state: RoomState, seat: Seat = state.turn): GameAction | null {
  if (!state.players[seat]) return null
  const playable = playableCards(state.players[seat].hand, state.board)
  let best: { cardId: string; slot: number; points: number } | null = null
  for (const card of playable) {
    const slots = isJoker(card) ? RANKS.map((_, index) => index).filter((slot) => !state.board[slot]) : [rankIndex(card.rank)]
    for (const slot of slots) {
      const occupant = state.board[slot]
      const stealing = Boolean(occupant && isJoker(occupant) && !isJoker(card))
      const points = stealing ? 0 : scoreForSlot(state.board, slot)
      if (!best || points > best.points) best = { cardId: card.id, slot, points }
    }
  }
  if (best) return { type: 'play', seat, cardId: best.cardId, slot: best.slot }

  if ((state.draws?.[seat] ?? TRADES_PER_TURN) > 0 && state.scores[seat] >= 1) {
    const fresh = state.drawnThisTurn?.[seat] ?? []
    const tradable = state.players[seat].hand.find((card) => !fresh.includes(card.id))
    if (tradable) return { type: 'trade', seat, cardId: tradable.id }
  }

  return { type: 'tradeAll', seat }
}

export const joinSpectator = (spectator: Spectator): GameAction => ({ type: 'joinSpectator', spectator })
export const leaveSpectator = (id: string): GameAction => ({ type: 'leaveSpectator', id })
