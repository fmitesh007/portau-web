import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { GameMode, RoomState } from '../../types/game'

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
export async function findPublicRoom(gameMode: GameMode, excludeCode?: string): Promise<RoomState | null> {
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
      && !state.players[1]?.name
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
  let query = supabase.from('rooms').update({ state: updated }).eq('code', updated.code)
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
