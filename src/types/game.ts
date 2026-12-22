export type Suit = 'sun' | 'moon' | 'bloom' | 'core'

export type NormalRank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K'
export type Rank = NormalRank | 'JOKER'
export type GameMode = 'standard' | 'blind_hand'

export interface Card {
  id: string
  rank: Rank
  suit: Suit
  joker?: boolean
  hidden?: false
}

// Masked opponent card: rank/suit are intentionally absent, never sent to the DOM.
export interface HiddenCard {
  id: string
  hidden: true
  rank?: never
  suit?: never
  joker?: never
}

export type CardView = Card | HiddenCard
export type Seat = 0 | 1

export interface Profile {
  id: string
  username: string
  chips: number
  glyphId: string
  avatarUrl?: string
  isGuest?: boolean
}

export interface PlayerIdentity {
  name: string
  profileId?: string
  glyphId?: string
  avatarUrl?: string
  isBot?: boolean
  chips?: number
  preferredBet?: number
}

export interface PlayerState extends PlayerIdentity {
  hand: Card[]
  chips: number
}

export interface PlayerView extends PlayerIdentity {
  name: string
  hand: CardView[]
  chips: number
}

export interface ScoreEvent {
  token: number
  seat: Seat
  slot: number
  points: number
}

export interface RoomState {
  code: string
  gameMode: GameMode
  isPublic?: boolean
  bet: number
  chipsSettled?: boolean
  players: [PlayerState, PlayerState]
  board: (Card | null)[]
  deck: Card[]
  discardPile?: Card[]
  scores: [number, number]
  // Single-card trades remaining in each seat's current turn (4 each).
  tradesLeft: [number, number]
  // Cards drawn by each player during the current turn; these cannot be traded again this turn.
  drawnThisTurn?: [string[], string[]]
  turn: Seat
  status: 'waiting' | 'playing' | 'finished'
  winner: Seat | null
  revision: number
  scoreEvent: ScoreEvent | null
  // Keyed by `<profileId-or-guest>:<seat>`; both keys present starts the next round.
  rematchVotes?: Record<string, boolean>
}

// What a viewer is allowed to render. Opponent hands may be redacted.
export type RoomView = Omit<RoomState, 'players'> & { players: [PlayerView, PlayerView] }

export type GameAction =
  | { type: 'join'; seat: Seat; name: string }
  | { type: 'joinP2P'; seat: Seat; name: string; profileId?: string; glyphId?: string; avatarUrl?: string; chips: number; bet?: number }
  | { type: 'play'; seat: Seat; cardId: string; slot: number }
  | { type: 'trade'; seat: Seat; cardId: string }
  | { type: 'tradeAll'; seat: Seat }
  | { type: 'addChips'; seat: Seat; amount: number }
  | { type: 'pass'; seat: Seat }
  | { type: 'rematch' }
  | { type: 'rematchVote'; seat: Seat; playerId: string }

export interface GameTransport {
  dispatch: (action: GameAction) => RoomState | null
  setState?: (state: RoomState) => void
  onState: (handler: (state: RoomState) => void) => void
  onDisconnect: (handler: () => void) => void
  close: () => void
}

export type PlayMode = 'local' | 'online'

export interface Session {
  code: string
  seat: Seat
  mode: PlayMode
  name: string
  playerId: string
  baseRevision?: number
  transport?: GameTransport
}
