import { Peer, type DataConnection } from 'peerjs'
import { applyAction } from './cards'
import type { GameAction, GameTransport, PlayerIdentity, RoomState } from '../types/game'

const ROOM_NOT_FOUND = 'Room not found or already started'
const NOT_ENOUGH_CHIPS = "Not enough chips for this room's stake"

type WireMessage =
  | { type: 'state'; state: RoomState }
  | { type: 'action'; action: GameAction }
  | { type: 'error'; message: string }

const isWireMessage = (value: unknown): value is WireMessage => {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  return message.type === 'state' || message.type === 'action' || (message.type === 'error' && typeof message.message === 'string')
}

class P2PTransport implements GameTransport {
  private connection: DataConnection | null = null
  private state: RoomState | null
  private readonly stateHandlers = new Set<(state: RoomState) => void>()
  private readonly disconnectHandlers = new Set<() => void>()
  private closed = false

  constructor(
    private readonly peer: Peer,
    initial: RoomState | null,
    private readonly role: 'host' | 'joiner',
  ) {
    this.state = initial
    peer.on('disconnected', () => this.notifyDisconnect())
    peer.on('error', () => this.notifyDisconnect())
  }

  get currentState(): RoomState | null {
    return this.state
  }

  attach(connection: DataConnection): void {
    if (this.connection && this.connection !== connection) connection.close()
    this.connection = connection
    connection.on('data', (data: unknown) => this.receive(data))
    connection.on('close', () => this.notifyDisconnect())
    connection.on('error', () => this.notifyDisconnect())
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
    if (this.connection?.open) this.connection.send({ type: 'action', action })
    return null
  }

  onState(handler: (state: RoomState) => void): void {
    this.stateHandlers.add(handler)
    if (this.state) handler(this.state)
  }

  onDisconnect(handler: () => void): void {
    this.disconnectHandlers.add(handler)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.connection?.close()
    this.peer.destroy()
    this.stateHandlers.clear()
    this.disconnectHandlers.clear()
  }

  private receive(data: unknown): void {
    if (!isWireMessage(data) || this.closed) return
    if (data.type === 'state') {
      this.state = data.state
      this.emitState(data.state)
      return
    }
    if (data.type === 'action' && this.role === 'host') this.dispatch(data.action)
  }

  private broadcast(message: WireMessage): void {
    if (this.connection?.open) this.connection.send(message)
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
  const peer = new Peer(id)
  const transport = new P2PTransport(peer, initial, 'host')
  try {
    await new Promise<void>((resolve, reject) => {
      peer.once('open', () => resolve())
      peer.once('error', (error) => {
        peer.destroy()
        reject(isErrorType(error, 'unavailable-id') ? new Error(ROOM_NOT_FOUND) : error)
      })
    })
  } catch (error) {
    transport.close()
    throw error
  }

  peer.on('connection', (connection) => {
    const identity = (connection.metadata ?? {}) as Partial<PlayerIdentity>
    const current = transport.currentState
    const reject = (message: string) => {
      const done = () => {
        connection.send({ type: 'error', message })
        connection.close()
      }
      if (connection.open) done()
      else connection.once('open', done)
    }
    if (!current || current.players[1].name) {
      reject(ROOM_NOT_FOUND)
      return
    }
    const chips = identity.chips ?? current.players[1].chips
    if (chips < (current.bet ?? 0)) {
      reject(NOT_ENOUGH_CHIPS)
      return
    }
    const joined = applyAction(current, {
      type: 'joinP2P',
      seat: 1,
      name: identity.name?.trim() || 'TENNO',
      profileId: identity.profileId,
      glyphId: identity.glyphId,
      avatarUrl: identity.avatarUrl,
      chips,
    })
    if (joined === current) {
      reject(ROOM_NOT_FOUND)
      return
    }
    const ready = () => {
      transport.attach(connection)
      transport.setState(joined)
    }
    if (connection.open) ready()
    else connection.once('open', ready)
  })

  return transport
}

export async function joinP2P(
  id: string,
  identity: PlayerIdentity,
  timeoutMs = 6000,
): Promise<{ transport: P2PTransport; state: RoomState }> {
  const peer = new Peer()
  const transport = new P2PTransport(peer, null, 'joiner')

  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      transport.close()
      reject(error)
    }
    const timer = window.setTimeout(() => fail(new Error(ROOM_NOT_FOUND)), timeoutMs)

    peer.once('error', (error) => {
      fail(isErrorType(error, 'peer-unavailable') ? new Error(ROOM_NOT_FOUND) : new Error(ROOM_NOT_FOUND))
    })
    peer.once('open', () => {
      const connection = peer.connect(id, { reliable: true, metadata: identity })
      transport.attach(connection)
      connection.on('data', (data: unknown) => {
        if (settled || !isWireMessage(data)) return
        if (data.type === 'error') {
          fail(new Error(data.message))
          return
        }
        if (data.type !== 'state') return
        settled = true
        window.clearTimeout(timer)
        resolve({ transport, state: data.state })
      })
    })
  })
}
