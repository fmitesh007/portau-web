export type Suit = 'sun' | 'moon' | 'bloom' | 'core'

export type NormalRank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K'
export type Rank = NormalRank | 'JOKER'
export type GameMode = 'standard' | 'blind_hand'
export type Seat = 0 | 1 | 2 | 3
export type PlayerCount = 2 | 3 | 4
export type PlayerRole = 'player' | 'spectator'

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

export interface Profile {
  id: string
  username: string
  chips: number
  glyphId: string
  avatarUrl?: string
  email?: string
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

export interface Spectator {
  id: string
  name: string
  profileId?: string
  glyphId?: string
  avatarUrl?: string
  isBot?: boolean
}

export interface ChatMessage {
  id: string
  senderId: string
  name: string
  glyphId?: string
  role: PlayerRole
  seat?: Seat
  text: string
  ts: number
}

export interface PlayerState extends PlayerIdentity {
  name: string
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
  playerCount: PlayerCount
  players: PlayerState[]
  spectators: Spectator[]
  board: (Card | null)[]
  deck: Card[]
  discardPile?: Card[]
  scores: number[]
  // Single-card trades remaining in each seat's current turn (4 each).
  draws: number[]
  // Cards drawn by each player during the current turn; these cannot be traded again this turn.
  drawnThisTurn: string[][]
  turn: Seat
  // Epoch ms when the current turn began; turnLimitSec 0 disables the timer.
  turnStartedAt?: number
  turnLimitSec?: number
  status: 'waiting' | 'playing' | 'finished'
  // Per-seat lobby ready flags; host seat 0 is never required to ready up.
  ready?: boolean[]
  startedByHost?: boolean
  winner: Seat | null
  winningSeats?: Seat[]
  revision: number
  scoreEvent: ScoreEvent | null
  // Keyed by `<profileId-or-guest>:<seat>`; all seats present starts the next round.
  rematchVotes?: Record<string, boolean>
  // Last 40 messages for late joiners; live transport is Broadcast / P2P relay.
  chat?: ChatMessage[]
  // Optional per-seat latency (ms) reported via presence/heartbeat.
  playerPings?: Record<number, number>
  // Seat that abandoned an active match (best-effort Cloud forfeit).
  forfeitedBy?: Seat
}

// What a viewer is allowed to render. Opponent hands may be redacted.
export type RoomView = Omit<RoomState, 'players'> & {
  players: PlayerView[]
  spectatorMode?: boolean
}

export type GameAction =
  | { type: 'join'; seat: Seat; name: string; profileId?: string; glyphId?: string; avatarUrl?: string; chips?: number; isBot?: boolean; preferredBet?: number }
  | { type: 'joinP2P'; seat: Seat; name: string; profileId?: string; glyphId?: string; avatarUrl?: string; chips: number; bet?: number }
  | { type: 'joinSpectator'; spectator: Spectator }
  | { type: 'leaveSpectator'; id: string }
  | { type: 'kickPlayer'; seat: Seat; target: Seat }
  | { type: 'kickSpectator'; seat: Seat; id: string }
  | { type: 'play'; seat: Seat; cardId: string; slot: number }
  | { type: 'trade'; seat: Seat; cardId: string }
  | { type: 'tradeAll'; seat: Seat }
  | { type: 'addChips'; seat: Seat; amount: number }
  | { type: 'pass'; seat: Seat }
  | { type: 'timeout'; seat: Seat }
  | { type: 'setReady'; seat: Seat; ready: boolean }
  | { type: 'startMatch'; seat: Seat; fillWithBots?: boolean }
  | { type: 'rematch' }
  | { type: 'rematchVote'; seat: Seat; playerId: string }
  | { type: 'forfeit'; seat: Seat }

export interface GameTransport {
  dispatch: (action: GameAction) => RoomState | null
  setState?: (state: RoomState) => void
  sendChat?: (msg: ChatMessage) => void
  recentChat?: ChatMessage[]
  onState: (handler: (state: RoomState) => void) => (() => void) | void
  onChat?: (handler: (msg: ChatMessage) => void) => (() => void) | void
  onPing?: (handler: (ms: number | null) => void) => (() => void) | void
  onPings?: (handler: (pings: Record<number, number>) => void) => (() => void) | void
  onDisconnect: (handler: () => void) => void
  leave?: (seat?: Seat, reason?: string) => void
  close: () => void
}

export type PlayMode = 'local' | 'online'

export interface Session {
  code: string
  seat: Seat
  mode: PlayMode
  name: string
  playerId: string
  role: PlayerRole
  spectatorId?: string
  isHost?: boolean
  custom?: boolean
  origin?: 'custom' | 'quick' | 'bot' | 'spectate'
  // True when an online session is backed by a Supabase room even if a P2P quick transport attaches.
  cloudRoom?: boolean
  // Actual gameplay transport for online sessions: direct P2P, Realtime-only, or Realtime fallback.
  connectionMode?: 'p2p' | 'cloud' | 'cloud-fallback'
  chat?: ChatMessage[]
  baseRevision?: number
  transport?: GameTransport
}
