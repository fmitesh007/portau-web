import type { GameMode, Profile } from '../types/game'
import { supabase } from './network/supabase'

export type FriendStatus = 'lobby' | 'in_game' | 'searching'

export type Friend = {
  id: string
  profileId: string
  username: string
  status?: FriendStatus
}

export type IncomingRequest = {
  id: string
  profileId: string
  username: string
  createdAt: string
}

export type FriendSnapshot = {
  friends: Friend[]
  incoming: IncomingRequest[]
  outgoing: number
  // Profile ids of pending outgoing requests, when known.
  outgoingIds?: string[]
}

export type LocalFriend = { id: string; username: string }

export type FriendshipStatus = 'none' | 'outgoing' | 'incoming' | 'friends' | 'self'

export type RoomInvite = {
  type: 'room-invite'
  fromName: string
  code: string
  transport: 'p2p' | 'cloud'
  gameMode: GameMode
  playerCount: number
  bet: number
}

const LOCAL_FRIENDS_KEY = 'portau.localFriends'

export const FRIENDS_TABLE_MISSING_MESSAGE =
  'Friends database not initialized. Run 003_friends.sql in Supabase SQL Editor.'

type SupabaseErrorLike = { code?: string; message?: string; details?: string }

export function isMissingFriendsTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code = '', message = '', details = '' } = error as SupabaseErrorLike
  const text = `${message} ${details}`.toLowerCase()
  return code === 'PGRST205'
    || code === '42P01'
    || (text.includes('friendships') && (text.includes('schema cache') || text.includes('does not exist')))
}

const throwFriendsError = (error: unknown): never => {
  if (isMissingFriendsTableError(error)) throw new Error(FRIENDS_TABLE_MISSING_MESSAGE)
  throw error
}

export const cloudFriendsEnabled = (profile: Profile | null): profile is Profile =>
  Boolean(supabase && profile && !profile.isGuest)

const usableProfileId = (id: string | null | undefined): id is string =>
  typeof id === 'string' && id.trim().length > 0 && !id.startsWith('guest-')

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&')

export function readLocalFriends(): LocalFriend[] {
  try {
    const raw = localStorage.getItem(LOCAL_FRIENDS_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item): LocalFriend[] => {
      if (typeof item === 'string') return [{ id: `local-${item.toLowerCase()}`, username: item }]
      if (!item || typeof item !== 'object') return []
      const value = item as Partial<LocalFriend>
      if (typeof value.username !== 'string' || !value.username.trim()) return []
      return [{ id: typeof value.id === 'string' ? value.id : `local-${value.username.toLowerCase()}`, username: value.username }]
    })
  } catch {
    return []
  }
}

function writeLocalFriends(friends: LocalFriend[]): void {
  localStorage.setItem(LOCAL_FRIENDS_KEY, JSON.stringify(friends))
}

export function addLocalFriend(username: string, selfUsername?: string | null): LocalFriend {
  const name = username.trim()
  if (!name) throw new Error('Enter a username')
  if (selfUsername && name.toLowerCase() === selfUsername.toLowerCase()) throw new Error('Cannot add yourself')
  const friends = readLocalFriends()
  if (friends.some((friend) => friend.username.toLowerCase() === name.toLowerCase())) {
    throw new Error('Already friends')
  }
  const friend = { id: `local-${name.toLowerCase()}-${Date.now()}`, username: name }
  writeLocalFriends([...friends, friend])
  return friend
}

export function removeLocalFriend(id: string): LocalFriend[] {
  const next = readLocalFriends().filter((friend) => friend.id !== id)
  writeLocalFriends(next)
  return next
}

type FriendshipRow = {
  id: string
  requester_id: string
  addressee_id: string
  status: 'pending' | 'accepted'
  created_at: string
}

export async function fetchFriends(profile: Profile): Promise<FriendSnapshot> {
  if (!cloudFriendsEnabled(profile) || !supabase) {
    return {
      friends: readLocalFriends().map((friend) => ({ id: friend.id, profileId: friend.id, username: friend.username })),
      incoming: [],
      outgoing: 0,
      outgoingIds: [],
    }
  }
  const { data, error } = await supabase
    .from('friendships')
    .select('id,requester_id,addressee_id,status,created_at')
    .or(`requester_id.eq.${profile.id},addressee_id.eq.${profile.id}`)
  if (error) throwFriendsError(error)
  const rows = (data ?? []) as FriendshipRow[]
  const otherIds = [...new Set(rows.map((row) => (row.requester_id === profile.id ? row.addressee_id : row.requester_id)))]
  const names = new Map<string, string>()
  if (otherIds.length) {
    const { data: profiles, error: profileError } = await supabase
      .from('profiles')
      .select('id,username')
      .in('id', otherIds)
    if (profileError) throw profileError
    for (const row of (profiles ?? []) as { id: string; username: string }[]) names.set(row.id, row.username)
  }
  const friends: Friend[] = []
  const incoming: IncomingRequest[] = []
  const outgoingIds: string[] = []
  let outgoing = 0
  for (const row of rows) {
    const otherId = row.requester_id === profile.id ? row.addressee_id : row.requester_id
    const username = names.get(otherId) ?? 'UNKNOWN TENNO'
    if (row.status === 'accepted') {
      friends.push({ id: row.id, profileId: otherId, username })
    } else if (row.addressee_id === profile.id) {
      incoming.push({ id: row.id, profileId: otherId, username, createdAt: row.created_at })
    } else {
      outgoing += 1
      outgoingIds.push(otherId)
    }
  }
  friends.sort((a, b) => a.username.localeCompare(b.username))
  incoming.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return { friends, incoming, outgoing, outgoingIds }
}

// Realtime friendship changes for the signed-in Cloud profile: incoming requests plus
// outgoing request updates when the other side accepts (or declines).
export function subscribeFriendshipChanges(profile: Profile, onChange: () => void): () => void {
  if (!cloudFriendsEnabled(profile) || !supabase) return () => {}
  const refresh = () => onChange()
  const channel = supabase
    .channel(`portau-friendships-${profile.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `addressee_id=eq.${profile.id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `requester_id=eq.${profile.id}` }, refresh)
    .subscribe()
  return () => {
    void supabase?.removeChannel(channel)
  }
}

export async function sendFriendRequest(profile: Profile, rawUsername: string): Promise<'sent' | 'accepted' | 'local'> {
  const name = rawUsername.trim()
  if (!name) throw new Error('Enter a username')
  if (!cloudFriendsEnabled(profile) || !supabase) {
    addLocalFriend(name, profile?.username)
    return 'local'
  }
  if (!usableProfileId(profile.id)) throw new Error('Sign in with a Cloud account to add friends')
  if (name.toLowerCase() === profile.username.toLowerCase()) throw new Error('Cannot add yourself')
  const { data: targets, error: targetError } = await supabase
    .from('profiles')
    .select('id,username')
    .ilike('username', escapeLike(name))
    .limit(5)
  if (targetError) throw new Error(`Could not look up username: ${targetError.message}`)
  const target = ((targets ?? []) as { id: string; username: string }[])
    .find((item) => item.username.toLowerCase() === name.toLowerCase())
  if (!target) throw new Error('User not found')
  return sendFriendRequestById(profile.id, target.id)
}

async function createOrAcceptFriendship(fromId: string, targetId: string): Promise<'sent' | 'accepted'> {
  if (!supabase) throw new Error('Cloud mode is not configured')
  const { data: rows, error: rowsError } = await supabase
    .from('friendships')
    .select('id,requester_id,addressee_id,status')
    .or(`requester_id.eq.${fromId},addressee_id.eq.${fromId}`)
  if (rowsError) {
    if (isMissingFriendsTableError(rowsError)) throw new Error(FRIENDS_TABLE_MISSING_MESSAGE)
    throw new Error(`Could not check friendship: ${rowsError.message}`)
  }
  const existing = ((rows ?? []) as FriendshipRow[]).find((row) =>
    (row.requester_id === fromId && row.addressee_id === targetId)
    || (row.requester_id === targetId && row.addressee_id === fromId))
  if (existing) {
    if (existing.status === 'accepted') throw new Error('Already friends')
    if (existing.requester_id === targetId) {
      const { error } = await supabase
        .from('friendships')
        .update({ status: 'accepted' })
        .eq('id', existing.id)
        .eq('addressee_id', fromId)
      if (error) {
        if (isMissingFriendsTableError(error)) throw new Error(FRIENDS_TABLE_MISSING_MESSAGE)
        throw new Error(`Could not accept friend request: ${error.message}`)
      }
      return 'accepted'
    }
    throw new Error('Request already pending')
  }
  const { error } = await supabase.from('friendships').insert({
    requester_id: fromId,
    addressee_id: targetId,
    status: 'pending',
  })
  if (error) {
    if (isMissingFriendsTableError(error)) throw new Error(FRIENDS_TABLE_MISSING_MESSAGE)
    if (error.code === '23505') throw new Error('Request already pending')
    throw new Error(`Could not send friend request: ${error.message}`)
  }
  return 'sent'
}

export async function sendFriendRequestById(fromProfileId: string, targetProfileId: string): Promise<'sent' | 'accepted'> {
  if (!supabase) throw new Error('Cloud mode is not configured')
  if (!usableProfileId(fromProfileId)) throw new Error('Sign in with a Cloud account to add friends')
  if (!usableProfileId(targetProfileId)) throw new Error('User not found')
  if (fromProfileId === targetProfileId) throw new Error('Cannot add yourself')
  return createOrAcceptFriendship(fromProfileId, targetProfileId)
}

export async function getFriendshipStatus(myId: string, targetId: string): Promise<FriendshipStatus> {
  if (!supabase || !usableProfileId(myId) || !usableProfileId(targetId)) return 'none'
  if (myId === targetId) return 'self'
  const { data, error } = await supabase
    .from('friendships')
    .select('id,requester_id,addressee_id,status')
    .or(`requester_id.eq.${myId},addressee_id.eq.${myId}`)
  if (error) {
    if (isMissingFriendsTableError(error)) throw new Error(FRIENDS_TABLE_MISSING_MESSAGE)
    throw new Error(`Could not check friendship: ${error.message}`)
  }
  const existing = ((data ?? []) as FriendshipRow[]).find((row) =>
    (row.requester_id === myId && row.addressee_id === targetId)
    || (row.requester_id === targetId && row.addressee_id === myId))
  if (!existing) return 'none'
  if (existing.status === 'accepted') return 'friends'
  return existing.requester_id === myId ? 'outgoing' : 'incoming'
}

export async function respondFriendRequest(profile: Profile, requestId: string, accept: boolean): Promise<void> {
  if (!cloudFriendsEnabled(profile) || !supabase) return
  if (accept) {
    const { error } = await supabase
      .from('friendships')
      .update({ status: 'accepted' })
      .eq('id', requestId)
      .eq('addressee_id', profile.id)
    if (error) throwFriendsError(error)
    return
  }
  const { error } = await supabase
    .from('friendships')
    .delete()
    .eq('id', requestId)
    .eq('addressee_id', profile.id)
  if (error) throwFriendsError(error)
}

export function subscribeFriendsPresence(
  profileId: string,
  status: FriendStatus,
  onMap: (statuses: Record<string, FriendStatus>) => void,
): () => void {
  if (!supabase) return () => {}
  const channel = supabase.channel('portau-lobby-presence', { config: { presence: { key: profileId } } })
  const sync = () => {
    const raw = channel.presenceState() as Record<string, Array<{ profileId?: string; status?: FriendStatus }>>
    const map: Record<string, FriendStatus> = {}
    for (const entries of Object.values(raw)) {
      for (const item of entries) {
        if (item.profileId && item.status) map[item.profileId] = item.status
      }
    }
    onMap(map)
  }
  channel
    .on('presence', { event: 'sync' }, sync)
    .subscribe((subscriptionStatus) => {
      if (subscriptionStatus === 'SUBSCRIBED') {
        void channel.track({ profileId, status })
      }
    })
  return () => {
    void channel.untrack()
    void supabase?.removeChannel(channel)
  }
}

export async function sendRoomInvite(friendProfileId: string, invite: RoomInvite): Promise<void> {
  if (!supabase) throw new Error('Invites require CLOUD ONLINE mode')
  await new Promise<void>((resolve, reject) => {
    const channel = supabase!.channel(`portau-invites-${friendProfileId}`)
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      window.setTimeout(() => { void supabase?.removeChannel(channel) }, 400)
      if (error) reject(error)
      else resolve()
    }
    const timer = window.setTimeout(() => finish(new Error('Invite timed out')), 4000)
    channel.subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        finish(new Error('Could not send invite'))
        return
      }
      if (status !== 'SUBSCRIBED') return
      void channel.send({ type: 'broadcast', event: 'room-invite', payload: invite })
        .then(() => finish())
        .catch(() => finish(new Error('Could not send invite')))
    })
  })
}

export function subscribeRoomInvites(profileId: string, onInvite: (invite: RoomInvite) => void): () => void {
  if (!supabase) return () => {}
  const channel = supabase
    .channel(`portau-invites-${profileId}`)
    .on('broadcast', { event: 'room-invite' }, ({ payload }) => {
      const invite = payload as Partial<RoomInvite> | undefined
      if (!invite || invite.type !== 'room-invite' || typeof invite.fromName !== 'string' || typeof invite.code !== 'string') return
      onInvite({
        type: 'room-invite',
        fromName: invite.fromName,
        code: invite.code.toUpperCase(),
        transport: invite.transport === 'p2p' ? 'p2p' : 'cloud',
        gameMode: invite.gameMode === 'blind_hand' ? 'blind_hand' : 'standard',
        playerCount: Number(invite.playerCount) || 2,
        bet: Math.max(0, Math.floor(Number(invite.bet) || 0)),
      })
    })
    .subscribe()
  return () => {
    void supabase?.removeChannel(channel)
  }
}
