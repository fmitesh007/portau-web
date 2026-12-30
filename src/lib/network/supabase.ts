import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage, GameMode, RoomState } from '../../types/game'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseEnabled = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = supabaseEnabled
  ? createClient(url!, anonKey!, { realtime: { params: { eventsPerSecond: 10 } } })
  : null

export async function fetchRoom(code: string): Promise<RoomState | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('rooms').select('state').eq('code', code).maybeSingle()
  if (error) throw error
  return (data?.state as RoomState) ?? null
}

export async function insertRoom(state: RoomState, isPublic = false): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('rooms').insert({ code: state.code, state, is_public: isPublic })
  if (error) throw error
}

export async function deleteRoom(code: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('rooms').delete().eq('code', code)
  if (error) throw error
}

// Best-effort janitorial work; matchmaking must not fail because cleanup failed.
export async function deleteStalePublicRooms(): Promise<void> {
  if (!supabase) return
  const cutoff = new Date(Date.now() - 5 * 60_000).toISOString()
  const { data, error } = await supabase
    .from('rooms')
    .select('code')
    .eq('is_public', true)
    .lt('created_at', cutoff)
  if (error || !data?.length) return
  await supabase.from('rooms').delete().in('code', data.map((row) => row.code))
}

// Filter room.state in JS: generated columns may not exist on older databases.
export async function findPublicRoom(gameMode: GameMode, excludeCode?: string, bet?: number): Promise<RoomState | null> {
  if (!supabase) return null
  void deleteStalePublicRooms()
  const { data, error } = await supabase
    .from('rooms')
    .select('code,state')
    .eq('is_public', true)
    .order('created_at', { ascending: true })
    .limit(20)
  if (error) throw error
  const found = data?.find((row) => {
    const state = row.state as RoomState | null | undefined
    return state?.status === 'waiting'
      && state.gameMode === gameMode
      && (bet === undefined || (state.bet ?? 0) === bet)
      && state.players.filter((player) => player.name).length < (state.playerCount ?? state.players.length)
      && row.code !== excludeCode
  })
  return (found?.state as RoomState | undefined) ?? null
}

export type QueueEntry = {
  id: string
  profile_id: string | null
  username: string
  room_code: string
  game_mode: GameMode
  bet: number
  created_at: string
}

export async function addToQueue(entry: Omit<QueueEntry, 'id' | 'created_at'>): Promise<string | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('matchmaking_queue').insert(entry).select('id').maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

export async function removeFromQueue(profileId: string | null): Promise<void> {
  if (!supabase || !profileId) return
  const { error } = await supabase.from('matchmaking_queue').delete().eq('profile_id', profileId)
  if (error) throw error
}

export async function deleteQueueEntry(id: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('matchmaking_queue').delete().eq('id', id)
  if (error) throw error
}

// When expectedRevision is given, the write is conditional: a newer opponent
// action wins and this returns false instead of overwriting it.
export async function saveRoom(state: RoomState, expectedRevision?: number): Promise<boolean> {
  if (!supabase) return true
  const updated = expectedRevision !== undefined ? { ...state, revision: expectedRevision + 1 } : state
  const patch = updated.isPublic === undefined ? { state: updated } : { state: updated, is_public: updated.isPublic }
  let query = supabase.from('rooms').update(patch).eq('code', updated.code)
  if (expectedRevision !== undefined) query = query.eq('state->>revision', String(expectedRevision))
  const { data, error } = await query.select('id')
  if (error) throw error
  return (data?.length ?? 0) > 0
}

export function subscribeRoom(code: string, onState: (state: RoomState) => void): () => void {
  if (!supabase) return () => {}
  const filter = `code=eq.${code}`
  const handler = (payload: { new: Record<string, unknown> | null }) => {
    const state = payload.new?.state as RoomState | undefined
    if (state) onState(state)
  }
  const channel = supabase
    .channel(`portau:${code}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms', filter }, handler)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rooms', filter }, handler)
    .subscribe()

  return () => {
    channel.unsubscribe()
    void supabase?.removeChannel(channel)
  }
}

export type ChatListener = (msg: ChatMessage) => void

type ChatRoom = { channel: RealtimeChannel; ready: boolean; queue: ChatMessage[]; listeners: Set<ChatListener> }
const chatRooms = new Map<string, ChatRoom>()

function getChatRoom(code: string): ChatRoom | null {
  if (!supabase) return null
  const existing = chatRooms.get(code)
  if (existing) return existing
  const room: ChatRoom = { channel: supabase.channel(`portau-chat-${code}`), ready: false, queue: [], listeners: new Set() }
  chatRooms.set(code, room)
  room.channel
    .on('broadcast', { event: 'chat' }, ({ payload }) => {
      const msg = payload as ChatMessage | undefined
      if (!msg?.id || typeof msg.text !== 'string') return
      for (const listener of room.listeners) listener(msg)
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        room.ready = true
        const pending = room.queue.splice(0)
        for (const msg of pending) void room.channel.send({ type: 'broadcast', event: 'chat', payload: msg })
      } else {
        room.ready = false
      }
    })
  return room
}

// Chat uses Realtime Broadcast only: no Postgres row writes per message.
export function subscribeChat(code: string, onMessage: ChatListener): () => void {
  const room = getChatRoom(code)
  if (!room) return () => {}
  room.listeners.add(onMessage)
  return () => {
    room.listeners.delete(onMessage)
    if (room.listeners.size > 0) return
    chatRooms.delete(code)
    void supabase?.removeChannel(room.channel)
  }
}

export function sendChat(code: string, msg: ChatMessage): void {
  const room = getChatRoom(code)
  if (!room) return
  if (room.ready) void room.channel.send({ type: 'broadcast', event: 'chat', payload: msg })
  else room.queue.push(msg)
}


export async function measureRoomPing(code: string): Promise<number | null> {
  if (!supabase) return null
  const started = performance.now()
  const { error } = await supabase.from('rooms').select('code').eq('code', code).maybeSingle()
  if (error) return null
  return Math.max(0, Math.round(performance.now() - started))
}

export type RoomPingReport = { seat: number; profileId?: string; ms: number }

type PingRoom = {
  channel: RealtimeChannel
  ready: boolean
  queue: RoomPingReport[]
  listeners: Set<(report: RoomPingReport) => void>
}

const pingRooms = new Map<string, PingRoom>()

const isPingReport = (value: unknown): value is RoomPingReport => {
  if (!value || typeof value !== 'object') return false
  const report = value as Record<string, unknown>
  return typeof report.seat === 'number' && Number.isInteger(report.seat) && report.seat >= 0 && report.seat <= 3
    && typeof report.ms === 'number' && Number.isFinite(report.ms) && report.ms >= 0 && report.ms <= 15000
    && (report.profileId === undefined || typeof report.profileId === 'string')
}

function getPingRoom(code: string): PingRoom | null {
  if (!supabase) return null
  const existing = pingRooms.get(code)
  if (existing) return existing
  const room: PingRoom = {
    channel: supabase.channel(`portau-ping-${code}`),
    ready: false,
    queue: [],
    listeners: new Set(),
  }
  pingRooms.set(code, room)
  room.channel
    .on('broadcast', { event: 'ping-report' }, ({ payload }) => {
      if (!isPingReport(payload)) return
      for (const listener of room.listeners) listener(payload)
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        room.ready = true
        const pending = room.queue.splice(0)
        for (const report of pending) void room.channel.send({ type: 'broadcast', event: 'ping-report', payload: report })
      } else {
        room.ready = false
      }
    })
  return room
}

export function subscribeRoomPings(code: string, onReport: (report: RoomPingReport) => void): () => void {
  const room = getPingRoom(code)
  if (!room) return () => {}
  room.listeners.add(onReport)
  return () => {
    room.listeners.delete(onReport)
    if (room.listeners.size > 0) return
    pingRooms.delete(code)
    void supabase?.removeChannel(room.channel)
  }
}

export function sendRoomPingReport(code: string, report: RoomPingReport): void {
  if (!isPingReport(report)) return
  const room = getPingRoom(code)
  if (!room) return
  if (room.ready) void room.channel.send({ type: 'broadcast', event: 'ping-report', payload: report })
  else room.queue.push(report)
}

export async function countRecentQueue(windowSec = 60): Promise<number> {
  if (!supabase) return 0
  const cutoff = new Date(Date.now() - windowSec * 1000).toISOString()
  const { count, error } = await supabase
    .from('matchmaking_queue')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', cutoff)
  if (error) throw error
  return count ?? 0
}

export type GlobalPresenceCounts = { online: number; searching: number }

export function subscribeGlobalPresence(
  payload: { userId: string; name: string; searching: boolean; gameMode: GameMode },
  onCounts: (counts: GlobalPresenceCounts) => void,
  onError: () => void,
): () => void {
  if (!supabase) return () => {}
  const channel = supabase.channel('portau-global-presence', { config: { presence: { key: payload.userId } } })
  const sync = () => {
    const raw = channel.presenceState() as Record<string, Array<{ searching?: boolean }>>
    const members = Object.values(raw).flat()
    onCounts({
      online: Object.keys(raw).length,
      searching: members.filter((item) => item.searching).length,
    })
  }
  channel
    .on('presence', { event: 'sync' }, sync)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track(payload)
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onError()
      }
    })
  return () => {
    void channel.untrack()
    void supabase?.removeChannel(channel)
  }
}
