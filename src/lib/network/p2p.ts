import { Peer, type DataConnection } from 'peerjs'
import { applyAction, createRoom, makeCode, MAX_CHAT_MESSAGES, reconcileBet, reconcileBetMulti } from '../game/cards'
import { CLOUD_STAKE_ROOM_ERROR, EXPERIMENTAL_NAT_ERROR } from '../transport'
import { parseIceServers } from './iceServers'
import type { ChatMessage, GameAction, GameMode, GameTransport, PlayerIdentity, PlayerRole, RoomState, Seat, Spectator } from '../../types/game'

const iceServers = parseIceServers(import.meta.env.VITE_ICE_SERVERS)
const peerOptions = { config: { iceServers } }

const ROOM_NOT_FOUND = 'Room not found or already started'
export const PEER_ID_UNAVAILABLE = 'Peer ID unavailable'
const MATCH_JOIN_FAILED = 'Could not join match, try again'

type HelloMessage = PlayerIdentity & { type: 'hello'; name: string; chips: number; preferredBet: number }
type JoinMetadata = PlayerIdentity & { kind?: 'player' | 'spectator'; spectatorId?: string; preferredBet?: number }
type Owner = { role: PlayerRole; seat?: Seat; spectatorId?: string }
type WireMessage =
  | { type: 'state'; state: RoomState }
  | { type: 'start'; state: RoomState }
  | { type: 'welcome'; state: RoomState; role: PlayerRole; seat: Seat | null; spectatorId?: string; chat: ChatMessage[] }
  | HelloMessage
  | { type: 'action'; action: GameAction }
  | { type: 'chat'; msg: ChatMessage }
  | { type: 'ping'; id: number; ts: number }
  | { type: 'pong'; id: number; ts: number }
  | { type: 'pings'; pings: Record<number, number> }
  | { type: 'peerLeft'; seat?: Seat; reason?: string }
  | { type: 'error'; message: string }

const isPingMap = (value: unknown): value is Record<number, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value as Record<string, unknown>).every(([key, ms]) =>
    /^\d+$/.test(key) && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= 15000)
}

const isWireMessage = (value: unknown): value is WireMessage => {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  return message.type === 'state'
    || message.type === 'start'
    || message.type === 'welcome'
    || message.type === 'hello'
    || message.type === 'action'
    || message.type === 'chat'
    || ((message.type === 'ping' || message.type === 'pong') && typeof message.id === 'number' && typeof message.ts === 'number')
    || (message.type === 'pings' && isPingMap(message.pings))
    || message.type === 'peerLeft'
    || (message.type === 'error' && typeof message.message === 'string')
}

const isHelloMessage = (value: unknown): value is HelloMessage =>
  isWireMessage(value) && value.type === 'hello' && typeof value.name === 'string' && typeof value.chips === 'number'

const isChatMessage = (value: unknown): value is ChatMessage => {
  if (!value || typeof value !== 'object') return false
  const msg = value as Record<string, unknown>
  return typeof msg.id === 'string' && typeof msg.text === 'string' && typeof msg.ts === 'number'
    && (msg.role === 'player' || msg.role === 'spectator')
}

export class P2PTransport implements GameTransport {
  private readonly connections = new Map<string, DataConnection>()
  private readonly owners = new Map<string, Owner>()
  private readonly stateHandlers = new Set<(state: RoomState) => void>()
  private readonly chatHandlers = new Set<(msg: ChatMessage) => void>()
  private readonly disconnectHandlers = new Set<() => void>()
  private readonly pingHandlers = new Set<(ms: number | null) => void>()
  private readonly pingsHandlers = new Set<(pings: Record<number, number>) => void>()
  private readonly rttByKey = new Map<string, number>()
  private readonly pendingPings = new Map<string, { id: number; ts: number }>()
  private state: RoomState | null
  private chat: ChatMessage[] = []
  private closed = false
  private pingSeq = 0
  private hostRtt: number | null = null
  private lastHostPings: Record<number, number> = {}
  private latestPings: Record<number, number> = {}
  private readonly pingTimer: number

  constructor(
    private readonly peer: Peer,
    initial: RoomState | null,
    private readonly role: 'host' | 'joiner',
  ) {
    this.state = initial
    this.pingTimer = window.setInterval(() => this.pingTick(), 2500)
    peer.on('disconnected', () => this.notifyDisconnect())
    peer.on('error', () => this.notifyDisconnect())
  }

  get currentState(): RoomState | null {
    return this.state
  }

  get recentChat(): ChatMessage[] {
    return this.chat
  }

  attach(connection: DataConnection, owner: Owner): void {
    const key = connection.peer
    this.connections.get(key)?.close()
    this.connections.set(key, connection)
    this.owners.set(key, owner)
    connection.on('data', (data: unknown) => this.receive(data, key))
    connection.on('close', () => this.forget(key))
    connection.on('error', () => this.forget(key))
    if (connection.open) this.sendPing(key)
    else connection.once('open', () => this.sendPing(key))
  }

  onPing(handler: (ms: number | null) => void): () => void {
    this.pingHandlers.add(handler)
    return () => this.pingHandlers.delete(handler)
  }

  onPings(handler: (pings: Record<number, number>) => void): () => void {
    this.pingsHandlers.add(handler)
    if (Object.keys(this.latestPings).length > 0) handler(this.latestPings)
    return () => this.pingsHandlers.delete(handler)
  }

  setState(state: RoomState): void {
    this.state = state
    this.broadcast({ type: 'state', state })
    this.emitState(state)
  }

  dispatch(action: GameAction): RoomState | null {
    if (this.closed) return null
    if (this.role === 'host' && this.state) {
      const next = applyAction(this.state, action)
      if (next === this.state) return null
      this.setState(next)
      return next
    }
    const connection = this.connections.values().next().value
    if (connection?.open) connection.send({ type: 'action', action })
    return null
  }

  seedChat(messages: ChatMessage[]): void {
    this.chat = messages.filter(isChatMessage).slice(-MAX_CHAT_MESSAGES)
  }

  sendChat(msg: ChatMessage): void {
    if (this.closed || !isChatMessage(msg)) return
    this.pushChat(msg)
    if (this.role === 'host') this.broadcast({ type: 'chat', msg })
    else {
      const connection = this.connections.values().next().value
      if (connection?.open) connection.send({ type: 'chat', msg })
    }
  }

  onState(handler: (state: RoomState) => void): () => void {
    this.stateHandlers.add(handler)
    if (this.state) handler(this.state)
    return () => this.stateHandlers.delete(handler)
  }

  onChat(handler: (msg: ChatMessage) => void): () => void {
    this.chatHandlers.add(handler)
    return () => this.chatHandlers.delete(handler)
  }

  onDisconnect(handler: () => void): void {
    this.disconnectHandlers.add(handler)
  }

  leave(seat?: Seat, reason = 'left'): void {
    if (this.closed) return
    const message: WireMessage = { type: 'peerLeft', seat, reason }
    if (this.role === 'host') this.broadcast(message)
    else {
      const connection = this.connections.values().next().value
      if (connection?.open) connection.send(message)
    }
    window.setTimeout(() => this.close(), 100)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    window.clearInterval(this.pingTimer)
    for (const connection of this.connections.values()) connection.close()
    this.connections.clear()
    this.owners.clear()
    this.rttByKey.clear()
    this.pendingPings.clear()
    this.peer.destroy()
    this.stateHandlers.clear()
    this.chatHandlers.clear()
    this.disconnectHandlers.clear()
    this.pingHandlers.clear()
    this.pingsHandlers.clear()
  }

  private receive(data: unknown, key: string): void {
    if (!isWireMessage(data) || this.closed) return
    if (data.type === 'ping') {
      this.connections.get(key)?.send({ type: 'pong', id: data.id, ts: data.ts })
      return
    }
    if (data.type === 'pong') {
      const pending = this.pendingPings.get(key)
      if (!pending || pending.id !== data.id) return
      this.pendingPings.delete(key)
      const ms = Math.max(0, Math.round(Date.now() - pending.ts))
      if (ms > 15000) return
      this.rttByKey.set(key, ms)
      this.emitPing(ms)
      if (this.role === 'host') {
        this.publishHostPings()
      } else {
        this.hostRtt = ms
        this.publishClientPings()
      }
      return
    }
    if (data.type === 'pings') {
      if (this.role !== 'host') {
        this.lastHostPings = { ...data.pings }
        this.publishClientPings()
      }
      return
    }
    if (data.type === 'peerLeft') {
      this.notifyDisconnect()
      return
    }
    if (data.type === 'state') {
      this.state = data.state
      this.emitState(data.state)
      return
    }
    if (data.type === 'chat' && isChatMessage(data.msg)) {
      this.pushChat(data.msg)
      if (this.role === 'host') this.broadcast({ type: 'chat', msg: data.msg }, key)
      return
    }
    if (data.type === 'action' && this.role === 'host' && this.state) {
      const owner = this.owners.get(key)
      const action = data.action
      if (owner?.role === 'spectator') {
        if (action.type !== 'leaveSpectator' || action.id !== owner.spectatorId) return
      } else if (owner?.role === 'player') {
        if ('seat' in action && action.seat !== owner.seat) return
      } else return
      this.dispatch(action)
    }
  }

  private pingTick(): void {
    if (this.closed) return
    const open = [...this.connections.keys()].filter((key) => this.connections.get(key)?.open)
    if (!open.length) {
      if (this.role === 'host' && Object.keys(this.latestPings).length > 0) this.emitPings({})
      return
    }
    for (const key of open) this.sendPing(key)
  }

  private sendPing(key: string): void {
    const connection = this.connections.get(key)
    if (!connection?.open || this.closed) return
    const id = ++this.pingSeq
    const ts = Date.now()
    this.pendingPings.set(key, { id, ts })
    connection.send({ type: 'ping', id, ts })
  }

  private publishHostPings(): void {
    const pings: Record<number, number> = {}
    let sum = 0
    let count = 0
    for (const [key, owner] of this.owners) {
      if (owner.role !== 'player' || owner.seat === undefined) continue
      const ms = this.rttByKey.get(key)
      if (ms === undefined) continue
      pings[owner.seat] = ms
      sum += ms
      count++
    }
    if (count > 0) pings[0] = Math.round(sum / count)
    this.emitPings(pings)
    this.broadcast({ type: 'pings', pings })
  }

  private publishClientPings(): void {
    const pings: Record<number, number> = { ...this.lastHostPings }
    if (this.hostRtt !== null) pings[0] = this.hostRtt
    this.emitPings(pings)
  }

  private emitPings(pings: Record<number, number>): void {
    this.latestPings = pings
    for (const handler of this.pingsHandlers) handler(pings)
  }

  private emitPing(ms: number | null): void {
    for (const handler of this.pingHandlers) handler(ms)
  }

  private pushChat(msg: ChatMessage): void {
    if (this.chat.some((item) => item.id === msg.id)) return
    this.chat = [...this.chat, msg].slice(-MAX_CHAT_MESSAGES)
    for (const handler of this.chatHandlers) handler(msg)
  }

  private broadcast(message: WireMessage, excludeKey?: string): void {
    for (const [key, connection] of this.connections) {
      if (key !== excludeKey && connection.open) connection.send(message)
    }
  }

  private forget(key: string): void {
    const owner = this.owners.get(key)
    this.connections.delete(key)
    this.owners.delete(key)
    this.pendingPings.delete(key)
    this.rttByKey.delete(key)
    if (!owner || this.closed) return
    if (this.role !== 'host') {
      if (owner.role === 'player') this.notifyDisconnect()
      return
    }
    if (!this.state) return
    if (owner.role === 'spectator' && owner.spectatorId) {
      const next = applyAction(this.state, { type: 'leaveSpectator', id: owner.spectatorId })
      if (next !== this.state) this.setState(next)
    } else if (owner.role === 'player' && this.state.status === 'playing') {
      this.notifyDisconnect()
    }
    this.publishHostPings()
  }

  private emitState(state: RoomState): void {
    for (const handler of this.stateHandlers) handler(state)
  }

  private notifyDisconnect(): void {
    if (this.closed) return
    for (const handler of this.disconnectHandlers) handler()
  }
}

const isErrorType = (error: unknown, type: string): boolean =>
  (error as { type?: string } | null)?.type === type

export async function createP2PHost(id: string, initial: RoomState): Promise<P2PTransport> {
  const peer = new Peer(id, peerOptions)
  const transport = new P2PTransport(peer, initial, 'host')
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        peer.destroy()
        reject(new Error('PeerJS open timed out'))
      }, 8000)
      peer.once('open', () => { window.clearTimeout(timer); resolve() })
      peer.once('error', (error) => {
        window.clearTimeout(timer)
        peer.destroy()
        reject(isErrorType(error, 'unavailable-id') ? new Error(ROOM_NOT_FOUND) : error)
      })
    })
  } catch (error) {
    transport.close()
    throw error
  }

  peer.on('connection', (connection) => {
    const metadata = (connection.metadata ?? {}) as Partial<JoinMetadata>
    const reject = (message: string) => {
      const done = () => {
        connection.send({ type: 'error', message })
        connection.close()
      }
      if (connection.open) done()
      else connection.once('open', done)
    }

    const ready = () => {
      const current = transport.currentState
      if (!current) { reject(ROOM_NOT_FOUND); return }
      // Experimental P2P joiners lock stake to 0 and must not enter a staked room.
      if (metadata.preferredBet === 0 && (current.bet ?? 0) > 0) { reject(CLOUD_STAKE_ROOM_ERROR); return }
      const freeSeat = current.players.findIndex((player) => !player.name) as Seat
      const asSpectator = metadata.kind === 'spectator' || freeSeat < 0 || current.status !== 'waiting'
      if (asSpectator) {
        const spectatorId = metadata.spectatorId || connection.peer
        const spectator: Spectator = {
          id: spectatorId,
          name: metadata.name?.trim() || 'SPECTATOR',
          profileId: metadata.profileId,
          glyphId: metadata.glyphId,
          avatarUrl: metadata.avatarUrl,
        }
        const joined = applyAction(current, { type: 'joinSpectator', spectator })
        if (joined === current) { reject(ROOM_NOT_FOUND); return }
        transport.attach(connection, { role: 'spectator', spectatorId })
        connection.send({ type: 'welcome', state: joined, role: 'spectator', seat: null, spectatorId, chat: transport.recentChat })
        transport.setState(joined)
        return
      }

      const chips = Math.max(0, Math.floor(metadata.chips ?? current.players[freeSeat].chips))
      const bet = reconcileBetMulti([...current.players.filter((player) => player.name), { chips }], metadata.preferredBet ?? current.bet)
      const joined = applyAction(current, {
        type: 'joinP2P',
        seat: freeSeat,
        name: metadata.name?.trim() || 'TENNO',
        profileId: metadata.profileId,
        glyphId: metadata.glyphId,
        avatarUrl: metadata.avatarUrl,
        chips,
        bet,
      })
      if (joined === current) { reject(ROOM_NOT_FOUND); return }
      transport.attach(connection, { role: 'player', seat: freeSeat })
      connection.send({ type: 'welcome', state: joined, role: 'player', seat: freeSeat, chat: transport.recentChat })
      transport.setState(joined)
    }
    if (connection.open) ready()
    else connection.once('open', ready)
  })

  return transport
}

export async function joinP2P(
  id: string,
  identity: PlayerIdentity & { preferredBet?: number },
  options: { timeoutMs?: number; asSpectator?: boolean; natHint?: boolean } = {},
): Promise<{ transport: P2PTransport; state: RoomState; role: PlayerRole; seat: Seat | null; spectatorId?: string; chat: ChatMessage[] }> {
  const peer = new Peer(peerOptions)
  const transport = new P2PTransport(peer, null, 'joiner')
  const timeoutMs = options.timeoutMs ?? 6000
  const natError = options.natHint ? EXPERIMENTAL_NAT_ERROR : ROOM_NOT_FOUND

  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      transport.close()
      reject(error)
    }
    const timer = window.setTimeout(() => fail(new Error(natError)), timeoutMs)

    peer.once('error', (error) => {
      const type = (error as { type?: string } | null)?.type
      if (options.natHint && type !== 'peer-unavailable' && type !== 'invalid-id') fail(new Error(EXPERIMENTAL_NAT_ERROR))
      else fail(new Error(ROOM_NOT_FOUND))
    })
    peer.once('open', () => {
      const metadata: JoinMetadata = {
        ...identity,
        kind: options.asSpectator ? 'spectator' : 'player',
        spectatorId: options.asSpectator ? peer.id : undefined,
      }
      const connection = peer.connect(id, { reliable: true, metadata })
      connection.on('error', () => fail(new Error(natError)))
      connection.on('close', () => fail(new Error(ROOM_NOT_FOUND)))
      connection.on('data', (data: unknown) => {
        if (settled || !isWireMessage(data)) return
        if (data.type === 'error') {
          fail(new Error(data.message))
          return
        }
        if (data.type !== 'welcome') return
        settled = true
        window.clearTimeout(timer)
        transport.attach(connection, {
          role: data.role,
          seat: data.seat ?? undefined,
          spectatorId: data.spectatorId,
        })
        const chat = (data.chat ?? []).filter(isChatMessage)
        transport.seedChat(chat)
        resolve({ transport, state: data.state, role: data.role, seat: data.seat, spectatorId: data.spectatorId, chat })
      })
    })
  })
}

export const CLOUD_QUICK_P2P_TIMEOUT_MS = 4000

// Cloud quick match already paired in Supabase; only now expose the room peer ID.
export function createCloudQuickP2PHost(
  code: string,
  state: RoomState,
  timeoutMs = CLOUD_QUICK_P2P_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<P2PTransport | null> {
  let peer: Peer
  try {
    peer = new Peer(`portau-room-${code}`, peerOptions)
  } catch {
    return Promise.resolve(null)
  }
  const transport = new P2PTransport(peer, state, 'host')
  return new Promise((resolve) => {
    let settled = false
    let timer: number
    const finish = (value: P2PTransport | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (!value) transport.close()
      resolve(value)
    }
    const onAbort = () => finish(null)
    timer = window.setTimeout(() => finish(null), timeoutMs)
    if (signal?.aborted) { finish(null); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    peer.once('error', () => finish(null))
    peer.on('connection', (connection) => {
      if (settled) { connection.close(); return }
      const onData = (data: unknown) => {
        if (!isHelloMessage(data)) return
        connection.off('data', onData)
        const ready = () => {
          if (settled) { connection.close(); return }
          transport.attach(connection, { role: 'player', seat: 1 })
          connection.send({ type: 'start', state: transport.currentState ?? state })
          finish(transport)
        }
        if (connection.open) ready()
        else connection.once('open', ready)
      }
      connection.on('data', onData)
    })
  })
}

// Joiner side: connect to the host's room peer after Supabase pairing; null means use Realtime.
export function joinCloudQuickP2P(
  code: string,
  state: RoomState,
  identity: { name: string; chips: number },
  timeoutMs = CLOUD_QUICK_P2P_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<P2PTransport | null> {
  let peer: Peer
  try {
    peer = new Peer(peerOptions)
  } catch {
    return Promise.resolve(null)
  }
  const transport = new P2PTransport(peer, state, 'joiner')
  return new Promise((resolve) => {
    let settled = false
    let timer: number
    const finish = (value: P2PTransport | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (!value) transport.close()
      resolve(value)
    }
    const onAbort = () => finish(null)
    timer = window.setTimeout(() => finish(null), timeoutMs)
    if (signal?.aborted) { finish(null); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    peer.once('error', () => finish(null))
    peer.once('open', () => {
      if (settled) return
      const connection = peer.connect(`portau-room-${code}`, { reliable: true })
      connection.on('open', () => {
        if (settled) { connection.close(); return }
        connection.send({ type: 'hello', name: identity.name, chips: identity.chips, preferredBet: state.bet ?? 0 })
      })
      connection.on('data', (data: unknown) => {
        if (settled || !isWireMessage(data)) return
        if (data.type === 'error') { finish(null); return }
        if (data.type !== 'start' && data.type !== 'welcome' && data.type !== 'state') return
        transport.attach(connection, { role: 'player', seat: 1 })
        finish(transport)
      })
      connection.on('error', () => finish(null))
      connection.on('close', () => finish(null))
    })
  })
}

// Quick match uses one shared peer ID per mode; whoever claims it hosts the pairing.
export async function createP2PQuickHost(
  id: string,
  host: PlayerIdentity & { chips: number },
  gameMode: GameMode,
  hostPref: number,
  turnLimitSec = 45,
): Promise<P2PTransport> {
  const peer = new Peer(id, peerOptions)
  const transport = new P2PTransport(peer, null, 'host')
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        peer.destroy()
        reject(new Error(MATCH_JOIN_FAILED))
      }, 8000)
      peer.once('open', () => { window.clearTimeout(timer); resolve() })
      peer.once('error', (error) => {
        window.clearTimeout(timer)
        peer.destroy()
        reject(isErrorType(error, 'unavailable-id') ? new Error(PEER_ID_UNAVAILABLE) : new Error(MATCH_JOIN_FAILED))
      })
    })
  } catch (error) {
    transport.close()
    throw error
  }

  peer.on('connection', (connection) => {
    const sendHostHello = () => {
      if (!connection.open) return
      connection.send({
        type: 'hello',
        name: host.name,
        profileId: host.profileId,
        glyphId: host.glyphId,
        avatarUrl: host.avatarUrl,
        chips: host.chips,
        preferredBet: hostPref,
      })
    }
    if (connection.open) sendHostHello()
    else connection.once('open', sendHostHello)
    const onHello = (data: unknown) => {
      if (!isHelloMessage(data) || transport.currentState) return
      const bet = reconcileBet(hostPref, host.chips, data.preferredBet, data.chips)
      const room = createRoom(makeCode(), [host.name, data.name], gameMode, [host.chips, data.chips], true, bet, 2, turnLimitSec)
      room.players[0] = { ...room.players[0], ...host, chips: host.chips, isBot: false }
      room.players[1] = { ...room.players[1], name: data.name, profileId: data.profileId, glyphId: data.glyphId, avatarUrl: data.avatarUrl, chips: data.chips, isBot: false }
      room.status = 'playing'
      room.revision = 1
      const ready = () => {
        connection.off('data', onHello)
        transport.attach(connection, { role: 'player', seat: 1 })
        connection.send({ type: 'start', state: room })
        transport.setState(room)
      }
      if (connection.open) ready()
      else connection.once('open', ready)
    }
    connection.on('data', onHello)
  })

  return transport
}

export async function joinP2PQuick(
  id: string,
  identity: PlayerIdentity & { chips: number; preferredBet: number },
  timeoutMs = 8000,
  natHint = false,
): Promise<{ transport: P2PTransport; state: RoomState }> {
  const peer = new Peer(peerOptions)
  const transport = new P2PTransport(peer, null, 'joiner')
  const failMessage = natHint ? EXPERIMENTAL_NAT_ERROR : MATCH_JOIN_FAILED

  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (message: string) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      transport.close()
      reject(new Error(message))
    }
    const timer = window.setTimeout(() => fail(natHint ? EXPERIMENTAL_NAT_ERROR : 'Match handshake timed out — try searching again'), timeoutMs)

    peer.once('error', () => fail(failMessage))
    peer.once('open', () => {
      const connection = peer.connect(id, { reliable: true })
      connection.on('error', () => fail(failMessage))
      connection.on('close', () => fail(failMessage))
      connection.on('open', () => {
        connection.send({
          type: 'hello',
          name: identity.name,
          profileId: identity.profileId,
          glyphId: identity.glyphId,
          avatarUrl: identity.avatarUrl,
          chips: identity.chips,
          preferredBet: identity.preferredBet,
        })
      })
      connection.on('data', (data: unknown) => {
        if (settled || !isWireMessage(data)) return
        if (data.type === 'error') return fail(data.message)
        if (data.type !== 'start' && data.type !== 'state') return
        settled = true
        window.clearTimeout(timer)
        transport.attach(connection, { role: 'player', seat: 1 })
        resolve({ transport, state: data.state })
      })
    })
  })
}
