import { useEffect, useRef, useState } from 'react'
import { applyAction, createRoom, makeCode, reconcileBetMulti, STARTING_CHIPS } from '../../lib/game/cards'
import {
  addToQueue,
  countRecentQueue,
  deleteQueueEntry,
  deleteRoom,
  deleteStalePublicRooms,
  fetchRoom,
  findPublicRoom,
  insertRoom,
  removeFromQueue,
  saveRoom,
  subscribeGlobalPresence,
  subscribeRoom,
  type GlobalPresenceCounts,
} from '../../lib/network/supabase'
import { fetchFriends, type FriendSnapshot, type FriendStatus, type RoomInvite } from '../../lib/friends'
import {
  CLOUD_QUICK_P2P_TIMEOUT_MS,
  createCloudQuickP2PHost,
  createP2PHost,
  createP2PQuickHost,
  joinCloudQuickP2P,
  joinP2P,
  joinP2PQuick,
  PEER_ID_UNAVAILABLE,
} from '../../lib/network/p2p'
import {
  CLOUD_STAKE_ROOM_ERROR,
  isCloudAuthEnabled,
  isExperimentalP2pActive,
  isExperimentalP2pEnabled,
  setExperimentalP2pEnabled,
  transportLabel,
} from '../../lib/transport'
import { saveProfile } from '../../lib/profile/auth'
import { isSfxEnabled, setSfxEnabled, sfx } from '../../lib/sfx'
import type { GameAction, GameMode, GameTransport, PlayerCount, Profile, RoomState, Seat, Session } from '../../types/game'
import { AvatarFrame } from '../../components/ui/AvatarFrame'
import { AuthModal } from '../../components/modals/AuthModal'
import { ChatPanel, useRoomChat } from '../../components/ui/ChatPanel'
import { ChipStoreModal } from '../../components/modals/ChipStoreModal'
import { FriendsModal } from '../../components/modals/FriendsModal'
import { FullscreenButton } from '../../components/ui/FullscreenButton'
import { ProfileModal } from '../../components/modals/ProfileModal'
import { SettingsModal } from '../../components/modals/SettingsModal'
import { StakeModal } from '../../components/modals/StakeModal'

type Props = {
  profile: Profile | null
  onProfileChange: (profile: Profile | null) => void
  onStart: (session: Session, room: RoomState) => void
  pendingInvite?: RoomInvite | null
  onPendingJoinConsumed?: () => void
  initialView?: 'home' | 'custom'
  onStatusChange?: (status: 'lobby' | 'searching') => void
  friendPresence?: Record<string, FriendStatus>
}

type Screen = 'modes' | 'custom' | 'waiting' | 'searching'
type CustomTab = 'create' | 'join'

const savedMode = (): GameMode => (localStorage.getItem('portau.gamemode') === 'blind_hand' ? 'blind_hand' : 'standard')
const savedTurnLimit = (): number => (localStorage.getItem('portau.turnTimer') === 'false' ? 0 : 45)
const roomId = (code: string) => `portau-room-${code}`
const ROOM_NOT_FOUND = 'Room not found or already started'
const STAKED_CLOUD_ONLY = 'Staked online matches require Cloud mode; choose 0 stake.'
const NOT_ENOUGH_CHIPS = "Not enough chips for this room's stake"
const COUNT_OPTIONS: { count: PlayerCount; label: string; title: string }[] = [
  { count: 2, label: '2P DUEL', title: 'Two players' },
  { count: 3, label: '3P TRIAD', title: 'Three-player free-for-all' },
  { count: 4, label: '4P SQUAD', title: 'Four-player free-for-all' },
]
type WagerKind = 'bot' | 'custom' | 'quick'
type InviteRoom = { code: string; gameMode: GameMode; playerCount: number; bet: number; transport: 'p2p' | 'cloud' }
const EMPTY_FRIENDS: FriendSnapshot = { friends: [], incoming: [], outgoing: 0 }

function FriendsIcon() {
  return (
    <svg viewBox="0 0 24 24" className="lobby-friends-icon" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15.5 20v-1.8a3.7 3.7 0 0 0-3.7-3.7H5.7A3.7 3.7 0 0 0 2 18.2V20" />
      <circle cx="8.75" cy="7.3" r="3.5" />
      <path d="M22 20v-1.8a3.7 3.7 0 0 0-2.8-3.58M16.2 4.02a3.5 3.5 0 0 1 0 6.56" />
    </svg>
  )
}

export function Lobby({ profile, onProfileChange, onStart, pendingInvite, onPendingJoinConsumed, initialView = 'home', onStatusChange, friendPresence = {} }: Props) {
  const [screen, setScreen] = useState<Screen>(() => (initialView === 'custom' ? 'custom' : 'modes'))
  const [customTab, setCustomTab] = useState<CustomTab>('create')
  const [gameMode, setGameMode] = useState<GameMode>(savedMode)
  const [playerCount, setPlayerCount] = useState<PlayerCount>(2)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [bet, setBet] = useState(0)
  const [wager, setWager] = useState<WagerKind | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showFriends, setShowFriends] = useState(false)
  const [showStore, setShowStore] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [dragOnly, setDragOnly] = useState(() => localStorage.getItem('portau.dragOnly') === 'true')
  const [turnTimer, setTurnTimer] = useState(() => localStorage.getItem('portau.turnTimer') !== 'false')
  const [soundOn, setSoundOn] = useState(() => isSfxEnabled())
  const [chatToasts, setChatToasts] = useState(() => localStorage.getItem('portau.chatToasts') !== 'false')
  const [adState, setAdState] = useState({ claims: 0, cooldownUntil: 0 })
  const [room, setRoom] = useState<RoomState | null>(null)
  const [copied, setCopied] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [mySession, setMySession] = useState<Session | null>(null)
  const [friendSnapshot, setFriendSnapshot] = useState<FriendSnapshot>(EMPTY_FRIENDS)
  const [presenceCounts, setPresenceCounts] = useState<GlobalPresenceCounts | null>(null)
  const [presenceFailed, setPresenceFailed] = useState(false)
  const [fallbackSearching, setFallbackSearching] = useState<number | null>(null)
  const [experimentalP2p, setExperimentalP2p] = useState(() => isExperimentalP2pActive())

  const p2pGameplay = !isCloudAuthEnabled || experimentalP2p
  // Shared-ID quick match is only a zero-setup fallback when Supabase is not configured.
  const quickId = (mode: GameMode) => `portau-qm-${mode}`

  const unsubscribe = useRef<(() => void) | null>(null)
  const queueId = useRef<string | null>(null)
  const started = useRef(false)
  const roomRef = useRef<RoomState | null>(null)
  const p2pRef = useRef<GameTransport | null>(null)
  const mySessionRef = useRef<Session | null>(null)
  const chatRef = useRef<RoomState['chat']>(undefined)
  const cloudAttemptRef = useRef<AbortController | null>(null)
  const seenIncomingRef = useRef<Set<string> | null>(null)

  useEffect(() => { roomRef.current = room }, [room])
  useEffect(() => { mySessionRef.current = mySession }, [mySession])

  const playerName = (profile?.username || name.trim() || 'TENNO').trim()
  const playerId = profile?.id ?? `guest-${playerName.toLowerCase()}`
  const chips = profile?.chips ?? STARTING_CHIPS
  const queueProfileId = profile && !profile.isGuest ? profile.id : null
  const identity = {
    name: playerName,
    profileId: profile?.id,
    glyphId: profile?.glyphId,
    avatarUrl: profile?.avatarUrl,
    chips,
  }

  const { messages: chatMessages, send: sendChat } = useRoomChat(
    screen === 'waiting' && room ? room.code : null,
    screen === 'waiting' ? p2pRef.current ?? undefined : undefined,
    mySession?.chat ?? room?.chat ?? [],
  )
  chatRef.current = chatMessages

  const selectMode = (next: GameMode) => {
    setGameMode(next)
    localStorage.setItem('portau.gamemode', next)
  }

  const setDragOnlyPref = (value: boolean) => {
    setDragOnly(value)
    localStorage.setItem('portau.dragOnly', String(value))
  }

  const setTurnTimerPref = (value: boolean) => {
    setTurnTimer(value)
    localStorage.setItem('portau.turnTimer', String(value))
  }

  const setSoundPref = (value: boolean) => {
    setSoundOn(value)
    setSfxEnabled(value)
  }

  const setChatToastsPref = (value: boolean) => {
    setChatToasts(value)
    localStorage.setItem('portau.chatToasts', String(value))
  }

  const clearQueue = () => {
    const id = queueId.current
    queueId.current = null
    if (id) void deleteQueueEntry(id).catch(() => {})
    else if (queueProfileId) void removeFromQueue(queueProfileId).catch(() => {})
  }

  // Cloud quick match is already paired in Supabase. 0-bet matches try direct P2P/TURN
  // for up to 5s, then fall back to Realtime; staked matches stay Cloud Realtime only.
  const startCloudQuickMatch = (role: 'host' | 'joiner', session: Session, paired: RoomState) => {
    if (started.current) return
    started.current = true
    const attempt = new AbortController()
    cloudAttemptRef.current?.abort()
    cloudAttemptRef.current = attempt
    clearQueue()
    const zeroBet = (paired.bet ?? 0) === 0
    const enter = (transport: GameTransport | null) => {
      if (attempt.signal.aborted) {
        transport?.close()
        return
      }
      if (cloudAttemptRef.current === attempt) cloudAttemptRef.current = null
      p2pRef.current = transport
      onStart({
        ...session,
        origin: session.origin ?? 'quick',
        cloudRoom: true,
        connectionMode: transport ? 'p2p' : zeroBet ? 'cloud-fallback' : 'cloud',
        transport: transport ?? undefined,
        chat: transport?.recentChat ?? session.chat ?? paired.chat,
      }, paired)
    }
    if (!zeroBet) {
      enter(null)
      return
    }
    const connecting = role === 'host'
      ? createCloudQuickP2PHost(paired.code, paired, CLOUD_QUICK_P2P_TIMEOUT_MS, attempt.signal)
      : joinCloudQuickP2P(paired.code, paired, { name: playerName, chips }, CLOUD_QUICK_P2P_TIMEOUT_MS, attempt.signal)
    void connecting.then(enter, () => enter(null))
  }

  const watchHostMatch = (transport: GameTransport) => {
    transport.onState((incoming) => {
      if (started.current) return
      if (incoming.players.some((player, seat) => seat > 0 && player.name) && incoming.status === 'playing') {
        started.current = true
        clearQueue()
        onStart({ code: incoming.code, seat: 0, mode: 'online', name: playerName, playerId, role: 'player', isHost: true, origin: 'quick', connectionMode: 'p2p', transport }, incoming)
      }
    })
  }

  const enterWaiting = (session: Session, initial: RoomState, transport?: GameTransport) => {
    started.current = false
    mySessionRef.current = session
    setMySession(session)
    p2pRef.current = transport ?? null
    roomRef.current = initial
    setRoom(initial)
    setCopied(false)
    setError('')
    setScreen('waiting')
  }

  const setExperimentalP2pPref = (value: boolean) => {
    if (!isCloudAuthEnabled) return
    setExperimentalP2pEnabled(value)
    setExperimentalP2p(value)
  }

  const startLocal = (amount: number, count: PlayerCount = 2) => {
    const stake = experimentalP2p ? 0 : Math.max(0, Math.floor(amount) || 0)
    const roomCode = makeCode()
    const names = Array.from({ length: count }, (_, seat) => (seat === 0 ? playerName : 'CEPHALON HONRA'))
    const stacks = Array.from({ length: count }, (_, seat) => (seat === 0 ? chips : Math.max(STARTING_CHIPS, stake)))
    const fresh = createRoom(roomCode, names, gameMode, stacks, false, stake, count, savedTurnLimit())
    fresh.players[0] = { ...fresh.players[0], ...identity, isBot: false }
    for (let seat = 1; seat < count; seat++) fresh.players[seat].isBot = true
    setError('')
    onStart({ code: roomCode, seat: 0, mode: 'local', name: playerName, playerId, role: 'player', origin: 'bot' }, fresh)
  }

  const createCustom = async (requestedAmount: number) => {
    const amount = experimentalP2p ? 0 : requestedAmount
    if (amount > 0 && !isCloudAuthEnabled) {
      setError(STAKED_CLOUD_ONLY)
      return
    }
    setBusy(true)
    setError('')
    try {
      const roomCode = makeCode()
      const names = [playerName, ...Array.from({ length: playerCount - 1 }, () => '')]
      const stacks = [chips, ...Array.from({ length: playerCount - 1 }, () => Math.max(STARTING_CHIPS, amount))]
      const fresh = createRoom(roomCode, names, gameMode, stacks, false, amount, playerCount, savedTurnLimit())
      fresh.players[0] = { ...fresh.players[0], ...identity }
      const session: Session = { code: roomCode, seat: 0, mode: 'online', name: playerName, playerId, role: 'player', isHost: true, origin: 'custom', custom: true }
      if (!isCloudAuthEnabled) {
        const transport = await createP2PHost(roomId(roomCode), fresh)
        enterWaiting({ ...session, connectionMode: 'p2p' }, fresh, transport)
      } else if (amount > 0) {
        await insertRoom(fresh, false)
        enterWaiting({ ...session, cloudRoom: true, connectionMode: 'cloud' }, fresh)
      } else {
        // 0-bet custom rooms prefer per-room P2P, with the Supabase row as Cloud fallback.
        await insertRoom(fresh, false)
        try {
          const transport = await createP2PHost(roomId(roomCode), fresh, CLOUD_QUICK_P2P_TIMEOUT_MS)
          enterWaiting({ ...session, cloudRoom: true, connectionMode: 'p2p' }, fresh, transport)
        } catch {
          enterWaiting({ ...session, cloudRoom: true, connectionMode: 'cloud-fallback' }, fresh)
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the room')
    } finally {
      setBusy(false)
    }
  }

  const joinExisting = async (
    rawCode: string,
    preferredBet?: number,
    asSpectator = false,
    allowFinishedSpectator = false,
    origin: 'custom' | 'spectate' = 'custom',
  ): Promise<{ session: Session; room: RoomState }> => {
    const target = rawCode.trim().toUpperCase()
    if (!/^[A-Z]{4}$/.test(target)) throw new Error(ROOM_NOT_FOUND)
    const remote = await fetchRoom(target)
    if (!remote) throw new Error(ROOM_NOT_FOUND)
    if (experimentalP2p && (remote.bet ?? 0) > 0) throw new Error(CLOUD_STAKE_ROOM_ERROR)
    // A finished room is only open to explicit spectators; regular joins still fail as before.
    if (remote.status === 'finished' && !asSpectator && !allowFinishedSpectator) throw new Error(ROOM_NOT_FOUND)
    if (remote.status !== 'waiting' && remote.status !== 'playing' && remote.status !== 'finished') throw new Error(ROOM_NOT_FOUND)
    const freeSeat = remote.players.findIndex((player) => !player.name) as Seat
    if (asSpectator || freeSeat < 0 || remote.status !== 'waiting') {
      const spectator = {
        id: playerId,
        name: playerName,
        profileId: profile?.id,
        glyphId: profile?.glyphId,
        avatarUrl: profile?.avatarUrl,
      }
      const joined = applyAction(remote, { type: 'joinSpectator', spectator })
      if (joined === remote) throw new Error(ROOM_NOT_FOUND)
      if (!(await saveRoom(joined, remote.revision))) throw new Error('Room changed while joining. Try again.')
      return {
        session: {
          code: target,
          seat: 0,
          mode: 'online',
          name: playerName,
          playerId,
          role: 'spectator',
          spectatorId: playerId,
          baseRevision: joined.revision,
          origin: asSpectator ? 'spectate' : origin,
          custom: origin === 'custom',
        },
        room: joined,
      }
    }
    const prefBet = experimentalP2p ? 0 : preferredBet ?? remote.bet
    const agreed = reconcileBetMulti([...remote.players.filter((p) => p.name), { chips }], prefBet)
    const joined = applyAction(remote, { type: 'joinP2P', seat: freeSeat, ...identity, chips, bet: agreed })
    if (joined === remote) throw new Error(ROOM_NOT_FOUND)
    if (!(await saveRoom(joined, remote.revision))) throw new Error('Room changed while joining. Try again.')
    return {
      session: {
        code: target,
        seat: freeSeat,
        mode: 'online',
        name: playerName,
        playerId,
        role: 'player',
        baseRevision: joined.revision,
        origin,
        custom: origin === 'custom',
      },
      room: joined,
    }
  }

  const joinP2PRoom = async (
    target: string,
    asSpectator: boolean,
    origin: 'custom' | 'spectate',
    forceZeroBet = false,
    timeoutMs?: number,
  ): Promise<{ session: Session; room: RoomState }> => {
    const { transport, state, role, seat, spectatorId, chat } = await joinP2P(
      roomId(target),
      { ...identity, preferredBet: forceZeroBet || experimentalP2p || !isCloudAuthEnabled ? 0 : undefined },
      { asSpectator, natHint: forceZeroBet || experimentalP2p, timeoutMs },
    )
    const joinedSession: Session = {
      code: target,
      seat: seat ?? 0,
      mode: 'online',
      name: playerName,
      playerId,
      role,
      spectatorId,
      chat,
      transport,
      cloudRoom: isCloudAuthEnabled ? true : undefined,
      connectionMode: 'p2p',
      origin: asSpectator || role === 'spectator' ? 'spectate' : origin,
      custom: origin === 'custom',
    }
    return { session: joinedSession, room: state }
  }

  const joinZeroBetP2PWithFallback = async (
    target: string,
    asSpectator: boolean,
    origin: 'custom' | 'spectate',
    allowFinishedSpectator = false,
  ): Promise<{ session: Session; room: RoomState }> => {
    try {
      return await joinP2PRoom(target, asSpectator, origin, true, CLOUD_QUICK_P2P_TIMEOUT_MS)
    } catch (err) {
      if (!isCloudAuthEnabled) throw err
      const joined = await joinExisting(target, undefined, asSpectator, allowFinishedSpectator, origin)
      return {
        ...joined,
        session: { ...joined.session, cloudRoom: true, connectionMode: 'cloud-fallback' },
      }
    }
  }

  const joinCustom = async (asSpectator = false) => {
    setBusy(true)
    setError('')
    try {
      const target = code.trim().toUpperCase()
      if (!/^[A-Z]{4}$/.test(target)) throw new Error(ROOM_NOT_FOUND)
      if (!isCloudAuthEnabled) {
        const joined = await joinP2PRoom(target, asSpectator, asSpectator ? 'spectate' : 'custom')
        if (joined.room.status !== 'waiting') {
          started.current = true
          p2pRef.current = joined.session.transport ?? null
          onStart(joined.session, joined.room)
          return
        }
        enterWaiting(joined.session, joined.room, joined.session.transport)
        return
      }
      const remote = await fetchRoom(target).catch(() => null)
      if (!remote) throw new Error(ROOM_NOT_FOUND)
      if ((remote.bet ?? 0) > 0) {
        if (experimentalP2p) throw new Error(CLOUD_STAKE_ROOM_ERROR)
        const joined = await joinExisting(target, undefined, asSpectator, false, asSpectator ? 'spectate' : 'custom')
        const session: Session = { ...joined.session, cloudRoom: true, connectionMode: 'cloud' }
        if (joined.room.status !== 'waiting') {
          started.current = true
          onStart({ ...session, chat: joined.room.chat }, joined.room)
          return
        }
        enterWaiting(session, joined.room)
        return
      }
      const joined = await joinZeroBetP2PWithFallback(target, asSpectator, asSpectator ? 'spectate' : 'custom')
      if (joined.room.status !== 'waiting') {
        started.current = true
        p2pRef.current = joined.session.transport ?? null
        onStart({ ...joined.session, chat: joined.session.chat ?? joined.room.chat }, joined.room)
        return
      }
      enterWaiting(joined.session, joined.room, joined.session.transport)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join the room')
    } finally {
      setBusy(false)
    }
  }

  const launch = async (build: (base: RoomState) => RoomState) => {
    const initial = roomRef.current
    if (!initial) return
    const usesP2p = Boolean(p2pRef.current)
    let base = initial
    let next = build(base)
    if (next === base) throw new Error('Waiting for all players to ready up')
    started.current = true
    try {
      if (!usesP2p) {
        // Re-read before writing so a player or spectator who just joined is kept and the revision matches.
        let saved = false
        for (let attempt = 0; attempt < 3 && !saved; attempt++) {
          const fresh = await fetchRoom(base.code).catch(() => null)
          if (fresh) {
            base = fresh
            roomRef.current = fresh
            setRoom(fresh)
            next = build(base)
            if (next === base) throw new Error('Waiting for all players to ready up')
          }
          saved = await saveRoom(next, base.revision)
          if (!saved) await new Promise((resolve) => window.setTimeout(resolve, 120))
        }
        if (!saved) throw new Error('Room changed while joining. Try again.')
        next = { ...next, revision: base.revision + 1 }
      }
    } catch (err) {
      started.current = false
      throw err
    }
    unsubscribe.current?.()
    unsubscribe.current = null
    const otherHumans = next.players.some((player, seat) => seat > 0 && player.name && !player.isBot)
    const hasPeers = otherHumans || (next.spectators?.length ?? 0) > 0
    if (!usesP2p) {
      if (!hasPeers) void deleteRoom(next.code).catch(() => {})
    } else if (hasPeers) {
      p2pRef.current?.setState?.(next)
    } else {
      p2pRef.current?.close()
      p2pRef.current = null
      if (isCloudAuthEnabled && mySessionRef.current?.cloudRoom) void deleteRoom(next.code).catch(() => {})
    }
    if (hasPeers) {
      const session = mySessionRef.current
      onStart({
        ...(session ?? { code: next.code, seat: 0, mode: 'online', name: playerName, playerId, role: 'player', origin: 'custom' as const }),
        transport: p2pRef.current ?? undefined,
        chat: p2pRef.current?.recentChat ?? (chatRef.current?.length ? chatRef.current : session?.chat ?? next.chat),
      }, next)
    } else {
      onStart({ code: next.code, seat: 0, mode: 'local', name: playerName, playerId, role: 'player', origin: 'custom', custom: true }, next)
    }
  }

  const startHostMatch = async (fillWithBots: boolean) => {
    const current = roomRef.current
    if (!current) return
    if (chips < (current.bet ?? 0)) { setError(NOT_ENOUGH_CHIPS); return }
    setBusy(true)
    setError('')
    try {
      await launch((base) => applyAction(base, { type: 'startMatch', seat: 0, fillWithBots }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the match')
    } finally {
      setBusy(false)
    }
  }

  const kickFromLobby = async (action: Extract<GameAction, { type: 'kickPlayer' | 'kickSpectator' }>) => {
    const current = roomRef.current
    const session = mySessionRef.current
    if (!current || !session?.isHost || current.status !== 'waiting') return
    setBusy(true)
    setError('')
    try {
      if (p2pRef.current) {
        p2pRef.current.dispatch(action)
        return
      }
      let base = current
      let next = applyAction(base, action)
      if (next === base) return
      let saved = await saveRoom(next, base.revision)
      if (!saved) {
        const fresh = await fetchRoom(base.code)
        if (!fresh) throw new Error(ROOM_NOT_FOUND)
        base = fresh
        next = applyAction(base, action)
        if (next === base) {
          roomRef.current = fresh
          setRoom(fresh)
          return
        }
        saved = await saveRoom(next, base.revision)
        if (!saved) throw new Error('Room changed while removing player. Try again.')
      }
      roomRef.current = next
      setRoom(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove player')
    } finally {
      setBusy(false)
    }
  }

  const toggleReady = async (ready: boolean) => {
    const current = roomRef.current
    const session = mySessionRef.current
    if (!current || !session || session.role !== 'player' || session.seat === 0) return
    const action: GameAction = { type: 'setReady', seat: session.seat, ready }
    setError('')
    if (p2pRef.current) {
      p2pRef.current.dispatch(action)
      return
    }
    try {
      let base = current
      let next = applyAction(base, action)
      if (next === base) return
      let saved = await saveRoom(next, base.revision)
      if (!saved) {
        const fresh = await fetchRoom(base.code)
        if (!fresh) throw new Error(ROOM_NOT_FOUND)
        base = fresh
        next = applyAction(base, action)
        if (next === base) {
          roomRef.current = fresh
          setRoom(fresh)
          return
        }
        saved = await saveRoom(next, base.revision)
        if (!saved) throw new Error('Room changed while updating ready state. Try again.')
      }
      roomRef.current = next
      setRoom(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update ready state')
    }
  }

  const joinQuickRoom = async (roomCode: string, amount: number): Promise<{ session: Session; room: RoomState }> => {
    let lastError: unknown = new Error(ROOM_NOT_FOUND)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        // Re-read the fresh row; never join a stale cached room or a mid-start room.
        const remote = await fetchRoom(roomCode)
        if (!remote || remote.status !== 'waiting') throw new Error(ROOM_NOT_FOUND)
        const freeSeat = remote.players.findIndex((player) => !player.name)
        if (freeSeat !== 1) throw new Error(ROOM_NOT_FOUND)
        const agreed = reconcileBetMulti([...remote.players.filter((p) => p.name), { chips }], amount)
        const joined = applyAction(remote, { type: 'joinP2P', seat: freeSeat as Seat, ...identity, chips, bet: agreed })
        if (joined === remote) throw new Error(ROOM_NOT_FOUND)
        const updated: RoomState = { ...joined, status: 'playing', isPublic: false }
        const saved = await saveRoom(updated, remote.revision)
        if (!saved) throw new Error(ROOM_NOT_FOUND)
        const next: RoomState = { ...updated, revision: remote.revision + 1 }
        return {
          session: { code: updated.code, seat: freeSeat as Seat, mode: 'online', name: playerName, playerId, role: 'player', baseRevision: next.revision, origin: 'quick', cloudRoom: true },
          room: next,
        }
      } catch (err) {
        lastError = err
        if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 120))
      }
    }
    throw lastError
  }

  const startQuick = async (requestedAmount: number) => {
    const amount = experimentalP2p ? 0 : requestedAmount
    if (amount > 0 && !isCloudAuthEnabled) {
      setError(STAKED_CLOUD_ONLY)
      return
    }
    setBusy(true)
    setError('')
    setElapsed(0)
    setPresenceFailed(false)
    setPresenceCounts(null)
    setFallbackSearching(null)
    cloudAttemptRef.current?.abort()
    cloudAttemptRef.current = null
    started.current = false
    queueId.current = null
    setRoom(null)
    roomRef.current = null
    setScreen('searching')
    try {
      if (isCloudAuthEnabled) {
        const existing = await findPublicRoom(gameMode, undefined, amount)
        if (existing && !started.current) {
          try {
            const joined = await joinQuickRoom(existing.code, amount)
            if (started.current) return
            clearQueue()
            startCloudQuickMatch('joiner', joined.session, joined.room)
            return
          } catch {
            // The room changed or started while joining; fall through and host our own room.
          }
        }
        if (started.current) return
        const roomCode = makeCode()
        const fresh = createRoom(roomCode, [playerName, ''], gameMode, [chips, Math.max(STARTING_CHIPS, amount)], true, amount, 2, savedTurnLimit())
        fresh.players[0] = { ...fresh.players[0], ...identity }
        await insertRoom(fresh, true)
        // A fallback poll may have joined another host while this insert was in flight.
        if (started.current) {
          void deleteRoom(roomCode).catch(() => {})
          return
        }
        roomRef.current = fresh
        setRoom(fresh)
        try {
          queueId.current = await addToQueue({
            profile_id: queueProfileId,
            username: playerName,
            room_code: roomCode,
            game_mode: gameMode,
            bet: amount,
          })
          // Match may have started while the queue insert was in flight.
          if (started.current && queueId.current) {
            const staleId = queueId.current
            queueId.current = null
            void deleteQueueEntry(staleId).catch(() => {})
          }
        } catch {
          // Queue is only a presence/count fallback; matchmaking still works from the public room row.
        }
        return
      }

      const id = quickId(gameMode)
      try {
        const transport = await createP2PQuickHost(id, identity, gameMode, amount, savedTurnLimit())
        p2pRef.current = transport
        watchHostMatch(transport)
        roomRef.current = null
        setRoom(null)
      } catch (err) {
        if (!(err instanceof Error) || err.message !== PEER_ID_UNAVAILABLE) throw err
        // Shared ID taken: become the joiner instead of reporting a failed search.
        const { transport, state } = await joinP2PQuick(id, { ...identity, preferredBet: amount }, 8000, experimentalP2p)
        if (started.current) return
        started.current = true
        p2pRef.current = transport
        onStart({ code: state.code, seat: 1, mode: 'online', name: playerName, playerId, role: 'player', origin: 'quick', connectionMode: 'p2p', transport }, state)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start matchmaking')
    } finally {
      setBusy(false)
    }
  }

  const cancelSearch = async () => {
    cloudAttemptRef.current?.abort()
    cloudAttemptRef.current = null
    started.current = true
    unsubscribe.current?.()
    unsubscribe.current = null
    if (isCloudAuthEnabled) {
      try {
        if (queueId.current) await deleteQueueEntry(queueId.current)
        else await removeFromQueue(queueProfileId)
        if (roomRef.current) await deleteRoom(roomRef.current.code)
        await deleteStalePublicRooms()
      } catch {
        // Best-effort cleanup: the room is no longer used by this client.
      }
    }
    p2pRef.current?.close()
    p2pRef.current = null
    queueId.current = null
    roomRef.current = null
    setRoom(null)
    setError('')
    setScreen('modes')
  }

  const leaveWaiting = async () => {
    started.current = true
    unsubscribe.current?.()
    unsubscribe.current = null
    const current = roomRef.current
    const session = mySessionRef.current
    if (p2pRef.current) {
      p2pRef.current.close()
      p2pRef.current = null
      if (isCloudAuthEnabled && current && session?.isHost) {
        try { await deleteRoom(current.code) } catch { /* ignore cleanup failure */ }
      }
    } else if (current) {
      try {
        if (session?.role === 'spectator' && session.spectatorId) {
          await saveRoom(applyAction(current, { type: 'leaveSpectator', id: session.spectatorId }))
        } else if (session?.isHost) {
          await deleteRoom(current.code)
        }
      } catch { /* ignore cleanup failure */ }
      void deleteStalePublicRooms()
    }
    mySessionRef.current = null
    setMySession(null)
    roomRef.current = null
    setRoom(null)
    setError('')
    setScreen('modes')
  }

  const fallbackToBot = async () => {
    await cancelSearch()
    startLocal(experimentalP2p ? 0 : bet)
  }

  const confirmWager = (requestedAmount: number) => {
    const amount = experimentalP2p ? 0 : requestedAmount
    setBet(amount)
    setWager(null)
    if (wager === 'bot') startLocal(amount)
    else if (wager === 'custom') void createCustom(amount)
    else if (wager === 'quick') void startQuick(amount)
  }

  const copyCode = () => {
    if (!room) return
    void navigator.clipboard?.writeText(room.code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }).catch(() => setError('Could not copy the room code'))
  }

  const grantChips = (amount: number) => {
    if (!profile) return
    const next = { ...profile, chips: profile.chips + amount }
    onProfileChange(next)
    void saveProfile(next).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not save chips'))
  }

  // Waiting room listener: players and spectators see lobby updates, then enter the table on start.
  useEffect(() => {
    if (screen !== 'waiting' || !mySession) return
    started.current = false
    const onKicked = () => {
      started.current = true
      unsubscribe.current?.()
      unsubscribe.current = null
      if (p2pRef.current) {
        p2pRef.current.close()
        p2pRef.current = null
      }
      mySessionRef.current = null
      setMySession(null)
      roomRef.current = null
      setRoom(null)
      setBusy(false)
      setCustomTab('join')
      setScreen('custom')
      setError('Removed from the room by the host')
    }
    const onIncoming = (incoming: RoomState) => {
      if (started.current) return
      if (incoming.status === 'waiting') {
        if (mySession.role === 'spectator' && mySession.spectatorId) {
          if (!(incoming.spectators ?? []).some((item) => item.id === mySession.spectatorId)) { onKicked(); return }
        } else if (mySession.role === 'player' && mySession.seat > 0) {
          const seated = incoming.players[mySession.seat]
          const stillSeated = Boolean(seated?.name)
            && seated.name === mySession.name
            && (!seated.profileId || seated.profileId === mySession.playerId)
          if (!stillSeated) { onKicked(); return }
        }
      }
      roomRef.current = incoming
      setRoom(incoming)
      if (started.current || (incoming.status !== 'playing' && incoming.status !== 'finished')) return
      started.current = true
      onStart({
        ...mySession,
        transport: p2pRef.current ?? undefined,
        chat: p2pRef.current?.recentChat ?? (chatRef.current?.length ? chatRef.current : incoming.chat ?? mySession.chat),
      }, incoming)
    }
    // Joining a room or spectating a match already in progress skips the waiting screen.
    if (roomRef.current && roomRef.current.status !== 'waiting') {
      onIncoming(roomRef.current)
      return
    }
    const p2pTransport = p2pRef.current
    const stop = p2pTransport
      ? p2pTransport.onState(onIncoming) ?? null
      : subscribeRoom(mySession.code, onIncoming)
    unsubscribe.current = stop
    // Hybrid 0-bet host: if a joiner could not reach us over WebRTC it joins via Supabase.
    const cloudBackup = Boolean(p2pTransport && mySession.isHost && mySession.cloudRoom && (roomRef.current?.bet ?? 0) === 0)
    const onCloudBackup = (incoming: RoomState) => {
      if (started.current) return
      const hasCloudJoiner = incoming.players.some((player, seat) => seat > 0 && player.name)
        || (incoming.spectators?.length ?? 0) > 0
      if (!hasCloudJoiner) return
      p2pTransport?.close()
      p2pRef.current = null
      mySessionRef.current = { ...mySession, cloudRoom: true, connectionMode: 'cloud-fallback' }
      setMySession(mySessionRef.current)
      roomRef.current = incoming
      setRoom(incoming)
      unsubscribe.current?.()
      unsubscribe.current = null
    }
    const cloudStop = cloudBackup ? subscribeRoom(mySession.code, onCloudBackup) : undefined
    const cloudPoll = cloudBackup
      ? window.setInterval(() => {
          if (started.current) return
          void fetchRoom(mySession.code).then((fresh) => { if (fresh) onCloudBackup(fresh) }).catch(() => {})
        }, 1000)
      : undefined
    // Cloud fallback: poll the room in case a Realtime UPDATE is missed or delayed.
    const poll = !p2pTransport
      ? window.setInterval(() => {
          if (started.current) return
          void fetchRoom(mySession.code).then((fresh) => {
            if (!fresh || started.current) return
            if (fresh.revision < (roomRef.current?.revision ?? 0)) return
            onIncoming(fresh)
          }).catch(() => {})
        }, 1000)
      : undefined
    return () => {
      stop?.()
      cloudStop?.()
      if (poll !== undefined) window.clearInterval(poll)
      if (cloudPoll !== undefined) window.clearInterval(cloudPoll)
      unsubscribe.current = null
    }
  }, [screen, mySession])

  useEffect(() => {
    if (screen !== 'searching') return
    const begin = Date.now()
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - begin) / 1000)), 250)
    return () => window.clearInterval(timer)
  }, [screen])

  // Cloud quick-match host: watch our own public room so a missed Realtime UPDATE cannot strand us searching.
  useEffect(() => {
    if (!isCloudAuthEnabled || screen !== 'searching' || !room) return
    const session: Session = { code: room.code, seat: 0, mode: 'online', name: playerName, playerId, role: 'player', isHost: true, origin: 'quick', cloudRoom: true }
    let stop: (() => void) | undefined
    let pollId: number | undefined
    let findId: number | undefined
    let switching = false
    const cleanup = () => {
      stop?.()
      if (pollId !== undefined) window.clearInterval(pollId)
      if (findId !== undefined) window.clearInterval(findId)
    }
    const enterHostMatch = (incoming: RoomState) => {
      if (started.current || switching) return
      if (incoming.status === 'playing' && incoming.players.some((player, seat) => seat > 0 && player.name)) {
        clearQueue()
        cleanup()
        startCloudQuickMatch('host', session, incoming)
        return
      }
      if (incoming.revision >= (roomRef.current?.revision ?? 0)) {
        roomRef.current = incoming
        setRoom(incoming)
      }
    }
    stop = subscribeRoom(room.code, enterHostMatch)
    pollId = window.setInterval(() => {
      if (started.current || switching) return
      void fetchRoom(room.code).then((fresh) => { if (fresh) enterHostMatch(fresh) }).catch(() => {})
    }, 1000)
    void fetchRoom(room.code).then((fresh) => { if (fresh) enterHostMatch(fresh) }).catch(() => {})

    // Two clients may create public rooms at once; the lower room code wins and the other joins it.
    const tryJoinLowerRoom = async () => {
      if (started.current || switching) return
      try {
        const found = await findPublicRoom(gameMode, room.code, bet)
        if (!found || found.code >= room.code || started.current || switching) return
        switching = true
        const joined = await joinQuickRoom(found.code, bet)
        if (started.current) return
        clearQueue()
        cleanup()
        void deleteRoom(room.code).catch(() => {})
        startCloudQuickMatch('joiner', joined.session, joined.room)
      } catch {
        switching = false
      }
    }
    findId = window.setInterval(() => void tryJoinLowerRoom(), 1000)
    return cleanup
  }, [screen, room?.code, gameMode, bet, playerName, playerId])

  // Cloud quick-match joiner fallback when no host room was available at launch.
  useEffect(() => {
    if (!isCloudAuthEnabled || screen !== 'searching' || room) return
    let cancelled = false
    const poll = async () => {
      if (started.current || cancelled) return
      try {
        const found = await findPublicRoom(gameMode, undefined, bet)
        if (!found || cancelled || started.current) return
        const joined = await joinQuickRoom(found.code, bet)
        if (cancelled || started.current) return
        clearQueue()
        startCloudQuickMatch('joiner', joined.session, joined.room)
      } catch {
        // Keep searching; the next poll retries with a fresh row.
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 1000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [screen, room, gameMode, bet, playerName, playerId])

  // Global presence for the quick-match online/searching counts (Cloud mode).
  useEffect(() => {
    if (!isCloudAuthEnabled) return
    let cancelled = false
    setPresenceCounts(null)
    setPresenceFailed(false)
    setFallbackSearching(null)
    const stop = subscribeGlobalPresence(
      { userId: playerId, name: playerName, searching: screen === 'searching', gameMode },
      (counts) => {
        if (cancelled) return
        setPresenceCounts(counts)
        setPresenceFailed(false)
      },
      () => { if (!cancelled) setPresenceFailed(true) },
    )
    return () => { cancelled = true; stop() }
  }, [playerId, playerName, screen, gameMode])

  useEffect(() => {
    if (!isCloudAuthEnabled || !presenceFailed) return
    let cancelled = false
    const load = () => {
      void countRecentQueue(60)
        .then((count) => { if (!cancelled) setFallbackSearching(count) })
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, 5000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [presenceFailed])

  // Friend request badge + list polling.
  useEffect(() => {
    if (!profile) { seenIncomingRef.current = null; setFriendSnapshot(EMPTY_FRIENDS); return }
    let cancelled = false
    const load = () => {
      void fetchFriends(profile)
        .then((snapshot) => {
          if (cancelled) return
          if (seenIncomingRef.current === null) {
            seenIncomingRef.current = new Set(snapshot.incoming.map((item) => item.id))
          }
          setFriendSnapshot(snapshot)
        })
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, isCloudAuthEnabled ? 10000 : 3000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [profile?.id, profile?.username, profile?.isGuest])

  useEffect(() => {
    const seen = seenIncomingRef.current
    if (!seen) return
    let added = false
    for (const request of friendSnapshot.incoming) {
      if (seen.has(request.id)) continue
      seen.add(request.id)
      added = true
    }
    if (added) sfx.friendNotify()
  }, [friendSnapshot.incoming])

  // Report lobby/searching presence so the app-level friends presence channel stays accurate.
  useEffect(() => {
    onStatusChange?.(screen === 'searching' ? 'searching' : 'lobby')
  }, [screen, onStatusChange])

  // Accepting a room invite from another player routes by the inviter's transport.
  useEffect(() => {
    if (!pendingInvite) return
    const invite = pendingInvite
    const target = invite.code.trim().toUpperCase()
    const joinViaP2P = invite.transport === 'p2p' && invite.bet === 0
    const consume = () => { onPendingJoinConsumed?.() }
    if (!joinViaP2P && !isCloudAuthEnabled) {
      consume()
      setError('Room invites work across devices in CLOUD ONLINE mode')
      setScreen('modes')
      return
    }
    if (!joinViaP2P && experimentalP2p && invite.bet > 0) {
      consume()
      setCode(target)
      setCustomTab('join')
      setScreen('custom')
      setError(CLOUD_STAKE_ROOM_ERROR)
      return
    }
    let cancelled = false
    setBusy(true)
    setError('')
    const joinInvite = async () => {
      try {
        // Join as a player when a seat is free; fall back to spectating full, running, or finished rooms.
        const joined = invite.bet === 0 && (isCloudAuthEnabled || invite.transport === 'p2p')
          ? await joinZeroBetP2PWithFallback(target, false, 'custom', true)
          : joinViaP2P
            ? await joinP2PRoom(target, false, 'custom', true)
            : await joinExisting(target, undefined, false, true, 'custom')
        if (cancelled) return
        const isJoiningSpectator = joined.session.role === 'spectator'
        const session: Session = {
          ...joined.session,
          origin: isJoiningSpectator ? 'spectate' : 'custom',
          custom: !isJoiningSpectator,
          cloudRoom: joined.session.cloudRoom ?? (isCloudAuthEnabled ? true : undefined),
          connectionMode: joined.session.connectionMode ?? (isCloudAuthEnabled ? 'cloud' : 'p2p'),
        }
        if (joined.room.status !== 'waiting') {
          started.current = true
          p2pRef.current = session.transport ?? null
          onStart({ ...session, chat: session.chat ?? joined.room.chat }, joined.room)
          return
        }
        enterWaiting(session, joined.room, session.transport)
      } catch (err) {
        if (cancelled) return
        setCode(target)
        setCustomTab('join')
        setScreen('custom')
        setError(err instanceof Error ? err.message : ROOM_NOT_FOUND)
      } finally {
        consume()
        if (!cancelled) setBusy(false)
      }
    }
    void joinInvite()
    return () => { cancelled = true }
  }, [pendingInvite])

  const refreshFriends = () => {
    if (!profile) return
    void fetchFriends(profile).then(setFriendSnapshot).catch(() => {})
  }

  useEffect(() => () => {
    cloudAttemptRef.current?.abort()
    cloudAttemptRef.current = null
    unsubscribe.current?.()
    if (!started.current) p2pRef.current?.close()
    if (queueId.current) void deleteQueueEntry(queueId.current)
    if (isCloudAuthEnabled && !isExperimentalP2pEnabled()) void deleteStalePublicRooms()
  }, [])

  const modeLabel = gameMode === 'blind_hand' ? 'BLIND HAND' : 'STANDARD'
  const modeBadge = <p className={`lobby-mode-badge ${gameMode === 'blind_hand' ? 'is-blind' : ''}`}>MODE: {modeLabel}</p>
  const namedPlayers = room?.players.filter((player) => player.name) ?? []
  const isHost = Boolean(mySession?.isHost)
  const spectator = mySession?.role === 'spectator'
  const totalSeats = room ? room.playerCount ?? room.players.length : 0
  const joinedSelf = Boolean(room && mySession && mySession.role === 'player' && mySession.seat > 0 && room.players[mySession.seat]?.name)
  const selfReady = Boolean(room && joinedSelf && mySession && room.ready?.[mySession.seat])
  const allJoinedHumansReady = Boolean(room && room.players.every((player, seat) => seat === 0 || !player.name || player.isBot || Boolean(room.ready?.[seat])))
  const seatsFull = totalSeats > 0 && namedPlayers.length >= totalSeats
  const hasEmptySeats = Boolean(room && room.players.some((player) => !player.name))
  const otherJoinedHumans = Boolean(room && room.players.some((player, seat) => seat > 0 && player.name && !player.isBot))
  const canStartMatch = Boolean(room && namedPlayers.length >= 2 && allJoinedHumansReady)
  const waitingStatus = seatsFull && allJoinedHumansReady && namedPlayers.length >= 2
    ? 'ALL PLAYERS READY — HOST MAY START'
    : 'WAITING FOR PLAYERS...'
  const botFillLabel = hasEmptySeats && otherJoinedHumans ? 'FILL EMPTY SEATS WITH CEPHALON HONRA' : 'START WITH BOTS'
  const pendingFriendCount = friendSnapshot.incoming.length
  const inviteRoom: InviteRoom | undefined = screen === 'waiting' && room
    ? {
        code: room.code,
        gameMode: room.gameMode,
        playerCount: room.playerCount ?? room.players.length,
        bet: room.bet ?? 0,
        transport: experimentalP2p ? 'p2p' : 'cloud',
      }
    : undefined
  const searchingPresence = isCloudAuthEnabled
    ? `ONLINE: ${presenceFailed ? '—' : presenceCounts?.online ?? '—'} · SEARCHING: ${presenceFailed ? fallbackSearching ?? '—' : presenceCounts?.searching ?? '—'}`
    : 'P2P MODE · 1 SEARCHING (YOU)'

  const sendMessage = (text: string) => sendChat(text, {
    senderId: spectator ? (mySession?.spectatorId ?? playerId) : playerId,
    name: playerName,
    glyphId: profile?.glyphId,
    role: spectator ? 'spectator' : 'player',
    seat: spectator ? undefined : mySession?.seat,
  })

  return (
    <main className="lobby-root void-bg flex h-[100dvh] max-h-[100dvh] min-h-[100dvh] items-center justify-center overflow-y-auto p-3 sm:p-6">
      <div className="lobby-panel panel-frame relative w-full max-w-2xl p-6 text-center sm:p-8">
        <div className="lobby-header flex items-center justify-between gap-4">
          <div className="lobby-title-block text-left">
            <p className="lobby-kicker font-rajdhani text-xs tracking-[0.5em] text-cyan-300/70">WARFRAME-STYLE CARD DUEL</p>
            <h1 className="lobby-title font-chakra text-4xl font-bold tracking-[0.25em] text-transparent bg-clip-text bg-gradient-to-b from-white via-cyan-100 to-cyan-500 drop-shadow-[0_0_18px_#00d8ff66] sm:text-5xl">
              PORTAU
            </h1>
            <p className={`transport-badge ${p2pGameplay ? 'is-p2p' : ''}`}>{transportLabel()}</p>
            {experimentalP2p && <span className="experimental-p2p-badge">EXPERIMENTAL P2P · 0 STAKE</span>}
          </div>
          <div className="lobby-account">
            {profile && (
              <button className="lobby-friends-button" onClick={() => setShowFriends(true)} aria-label="Friends" title="FRIENDS">
                <FriendsIcon />
                {pendingFriendCount > 0 && <span className="friends-badge">{pendingFriendCount > 99 ? '99+' : pendingFriendCount}</span>}
              </button>
            )}
            {profile ? (
              <button className="lobby-profile-pill" onClick={() => setShowProfile(true)} aria-label="Open profile" title="Open profile">
                <AvatarFrame square variant="cyan" className="h-10 w-10" glyphId={profile.glyphId} avatarUrl={profile.avatarUrl} />
                <span className="lobby-profile-copy">
                  <span className="lobby-profile-name">{profile.username}</span>
                  <span className="lobby-profile-chips">◇ {profile.chips.toLocaleString()}</span>
                </span>
              </button>
            ) : (
              <>
                <AvatarFrame variant="cyan" className="h-10 w-10" />
                <div className="text-left">
                  <p className="font-rajdhani text-xs tracking-widest text-white/80">GUEST</p>
                  <p className="font-rajdhani text-[10px] tracking-widest text-cyan-200/60">{STARTING_CHIPS.toLocaleString()} CHIPS</p>
                </div>
                <button className="ghost-button" onClick={() => setShowAuth(true)}>SIGN IN / REGISTER</button>
              </>
            )}
            <button className="settings-button" onClick={() => setShowSettings(true)} aria-label="Open settings" title="Settings">⚙</button>
            <FullscreenButton />
          </div>
        </div>
        <p className="lobby-subtitle mt-2 font-rajdhani text-sm tracking-widest text-white/50">CLAIM THE THIRTEEN SLOTS. OUTSCORE YOUR RIVAL.</p>

        {(screen === 'modes' || screen === 'custom') && (
          <>
            <div className="lobby-mode-row mt-6 flex items-center justify-center gap-2">
              {([['standard', 'STANDARD PORTAU'], ['blind_hand', 'BLIND HAND']] as [GameMode, string][]).map(([option, label]) => (
                <button
                  key={option}
                  className={`mode-tab ${gameMode === option ? 'is-active' : ''}`}
                  onClick={() => selectMode(option)}
                  title={option === 'standard' ? 'OFFICIAL PORTAU' : 'Opponent hand stays face-down'}
                >
                  {label}
                </button>
              ))}
            </div>
            {modeBadge}
          </>
        )}

        {screen === 'modes' && error && <p className="mt-3 font-rajdhani text-sm text-red-300" role="alert">{error}</p>}

        {screen === 'modes' && (
          <div className="lobby-cards lobby-modes mt-6">
            <button className="lobby-card" onClick={() => setWager('bot')}>
              <span className="lobby-card-index">01</span>
              <span className="lobby-card-title">PLAY VS CEPHALON HONRA</span>
              <span className="lobby-card-copy">Instant local match. No room code needed.</span>
              <span className="action-button mt-3 w-full">PLAY VS CEPHALON HONRA</span>
            </button>
            <button
              className="lobby-card"
              onClick={() => { setCustomTab('create'); setError(''); setScreen('custom') }}
            >
              <span className="lobby-card-index">02</span>
              <span className="lobby-card-title">CUSTOM LOBBY</span>
              <span className="lobby-card-copy">Create a 2–4 player room or join a friend with a 4-letter code.</span>
              <span className="action-button mt-3 w-full">CUSTOM LOBBY</span>
            </button>
            <button className="lobby-card" onClick={() => setWager('quick')}>
              <span className="lobby-card-index">03</span>
              <span className="lobby-card-title">ONLINE QUICK MATCH</span>
              <span className="lobby-card-copy">
                {p2pGameplay ? 'Peer-to-peer matchmaking. No setup needed.' : 'Paired automatically with the next waiting Tenno.'}
              </span>
              <span className="action-button mt-3 w-full">FIND ONLINE MATCH</span>
            </button>
          </div>
        )}

        {screen === 'custom' && (
          <div className="lobby-compact-section mt-6">
            <nav className="store-tabs lobby-tabs" aria-label="Custom lobby actions">
              <button className={`store-tab ${customTab === 'create' ? 'is-active' : ''}`} onClick={() => { setCustomTab('create'); setError('') }}>CREATE ROOM</button>
              <button className={`store-tab ${customTab === 'join' ? 'is-active' : ''}`} onClick={() => { setCustomTab('join'); setError('') }}>JOIN ROOM</button>
            </nav>
            <div className="lobby-form">
              {!profile && (
                <label className="block">
                  <span className="field-label">TENNO NAME</span>
                  <input className="field-input" value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder="Enter username" />
                </label>
              )}
              {customTab === 'create' && (
                <div>
                  <span className="field-label">PLAYERS</span>
                  <div className="lobby-count-row">
                    {COUNT_OPTIONS.map((option) => (
                      <button
                        key={option.count}
                        className={`mode-tab ${playerCount === option.count ? 'is-active' : ''}`}
                        onClick={() => setPlayerCount(option.count)}
                        title={option.title}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {customTab === 'join' && (
                <label className="block">
                  <span className="field-label">ROOM CODE (4 LETTERS)</span>
                  <input className="field-input tracking-[0.35em]" value={code} maxLength={4} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ABCD" />
                </label>
              )}
              {error && <p className="font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
              {customTab === 'create' ? (
                <button className="action-button w-full" disabled={busy} onClick={() => setWager('custom')}>CREATE CUSTOM ROOM</button>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <button className="action-button w-full" disabled={busy} onClick={() => void joinCustom(false)}>JOIN ROOM</button>
                  <button className="ghost-button w-full" disabled={busy} onClick={() => void joinCustom(true)}>JOIN AS SPECTATOR</button>
                </div>
              )}
              <button className="ghost-button" onClick={() => { setScreen('modes'); setError('') }}>BACK TO MODES</button>
            </div>
          </div>
        )}

        {screen === 'waiting' && room && (
          <div className="lobby-waiting-grid mt-5 text-left">
            <div className="lobby-compact-section">
              <p className={`lobby-waiting-status font-rajdhani text-xs tracking-[0.4em] text-center ${waitingStatus.startsWith('ALL') ? 'is-ready' : ''}`}>
                {waitingStatus}
              </p>
              <div className="lobby-invite">
                <p className="font-rajdhani text-[10px] tracking-[0.35em] text-white/45">INVITE / ROOM CODE</p>
                <p className="lobby-room-code">{room.code}</p>
                <div className="lobby-invite-actions">
                  <button className="ghost-button" onClick={copyCode}>{copied ? 'COPIED' : 'COPY'}</button>
                  <button className="ghost-button" onClick={() => setShowFriends(true)}>INVITE FRIENDS</button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                {modeBadge}
                <p className={`lobby-mode-badge ${(room.bet ?? 0) > 0 ? 'is-blind' : ''}`}>STAKE: ◇ {(room.bet ?? 0).toLocaleString()}</p>
                {mySession?.connectionMode && (
                  <span className={`connection-badge is-${mySession.connectionMode}`}>
                    {mySession.connectionMode === 'p2p' ? 'P2P DIRECT' : mySession.connectionMode === 'cloud-fallback' ? 'CLOUD FALLBACK' : 'CLOUD ONLINE'}
                  </span>
                )}
              </div>
              <p className="mt-3 font-rajdhani text-[11px] tracking-[0.3em] text-cyan-200/70">
                PLAYERS ({namedPlayers.length}/{room.playerCount ?? room.players.length})
              </p>
              <div className="lobby-players mt-2">
                {room.players.map((player, seat) => {
                  const isSelfSeat = mySession?.seat === seat && !spectator
                  const playerReady = seat === 0 || player.isBot || Boolean(room.ready?.[seat])
                  return (
                    <div key={seat} className={`lobby-player ${player.name ? '' : 'is-empty'}`}>
                      <AvatarFrame variant={seat === 0 ? 'cyan' : 'silver'} className="h-9 w-9" glyphId={player.glyphId} avatarUrl={player.avatarUrl} />
                      <div className="min-w-0 flex-1 text-left">
                        <p className="lobby-player-meta font-rajdhani text-[10px] tracking-widest text-white/45">
                          <span className="lobby-player-seat">{seat === 0 ? 'HOST' : `P${seat + 1}`}</span>
                          {isSelfSeat && <span className="lobby-player-tag">YOU</span>}
                          {player.isBot && <span className="lobby-player-tag">BOT</span>}
                        </p>
                        <p className="truncate font-chakra text-xs tracking-widest text-white">{player.name || 'OPEN SEAT'}</p>
                      </div>
                      {!player.name ? (
                        <span className="lobby-ready-badge is-waiting">WAITING...</span>
                      ) : playerReady ? (
                        <span className="lobby-ready-badge is-ready">READY</span>
                      ) : (
                        <span className="lobby-ready-badge is-not-ready">NOT READY</span>
                      )}
                      {isHost && seat > 0 && player.name && !player.isBot && (
                        <button
                          type="button"
                          className="lobby-kick-button"
                          disabled={busy}
                          onClick={() => void kickFromLobby({ type: 'kickPlayer', seat: 0, target: seat as Seat })}
                          aria-label={`Kick ${player.name} from lobby`}
                          title={`Kick ${player.name}`}
                        >
                          KICK
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              <p className="mt-3 font-rajdhani text-[11px] tracking-[0.3em] text-white/45">
                SPECTATORS ({room.spectators?.length ?? 0})
              </p>
              {(room.spectators?.length ?? 0) > 0 && (
                <div className="lobby-spectators mt-1">
                  {room.spectators.map((item) => (
                    <span key={item.id} className="lobby-spectator-chip">
                      <AvatarFrame variant="silver" className="h-5 w-5" glyphId={item.glyphId} avatarUrl={item.avatarUrl} />
                      {item.name}
                      {isHost && (
                        <button
                          type="button"
                          className="lobby-spectator-kick"
                          disabled={busy}
                          onClick={() => void kickFromLobby({ type: 'kickSpectator', seat: 0, id: item.id })}
                          aria-label={`Kick ${item.name} from lobby`}
                          title={`Kick ${item.name}`}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              {error && <p className="mt-3 font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
              {joinedSelf && (
                <button
                  className={`action-button lobby-ready-toggle mt-3 w-full ${selfReady ? 'is-ready' : ''}`}
                  disabled={busy}
                  onClick={() => void toggleReady(!selfReady)}
                >
                  {selfReady ? 'CANCEL READY' : 'MARK READY'}
                </button>
              )}
              {isHost && (
                <div className="mt-3 grid gap-2">
                  <button className="action-button" disabled={busy || !canStartMatch} onClick={() => void startHostMatch(false)}>START MATCH</button>
                  {!canStartMatch && <p className="lobby-ready-caption">Waiting for all players to ready up</p>}
                  <button className="ghost-button lobby-bot-fill w-full" disabled={busy || !allJoinedHumansReady} onClick={() => void startHostMatch(true)}>{botFillLabel}</button>
                </div>
              )}
              <button className="ghost-button mt-2 w-full" onClick={() => void leaveWaiting()}>
                {spectator ? 'LEAVE SPECTATE' : 'LEAVE ROOM'}
              </button>
            </div>
            <ChatPanel
              className="lobby-chat"
              messages={chatMessages}
              onSend={sendMessage}
              name={playerName}
              glyphId={profile?.glyphId}
              role={spectator ? 'spectator' : 'player'}
              seat={spectator ? undefined : mySession?.seat}
            />
          </div>
        )}

        {screen === 'searching' && (
          <div className="lobby-compact-section mt-6">
            <div className="search-radar" aria-hidden="true"><span /><span /><span /></div>
            <p className="mt-6 font-chakra text-lg tracking-[0.25em] text-cyan-200">
              {experimentalP2p ? 'EXPERIMENTAL P2P SEARCH · 0 STAKE' : 'SEARCHING FOR OPPONENT...'}
            </p>
            <p className="font-rajdhani text-xs tracking-widest text-white/45">{elapsed}s · MODE: {modeLabel} · STAKE: ◇ {bet.toLocaleString()} · {transportLabel()}</p>
            <p className="search-presence font-rajdhani text-[11px] font-bold tracking-[0.16em] text-cyan-200/85">{searchingPresence}</p>
            {error && <p className="mt-4 font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
            {error && (
              <button className="action-button mt-3 w-full" disabled={busy} onClick={() => { setError(''); void startQuick(bet) }}>
                RETRY SEARCH
              </button>
            )}
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button className="ghost-button" onClick={() => void cancelSearch()}>CANCEL SEARCH</button>
              {elapsed >= 15 && (
                <button className="action-button" onClick={() => void fallbackToBot()}>NO PLAYERS FOUND — PLAY VS CEPHALON HONRA</button>
              )}
            </div>
          </div>
        )}

        <p className="lobby-help mt-6 font-rajdhani text-[11px] leading-relaxed tracking-wider text-white/35">
          Drag a card onto its matching rank to score. Trade to chase a better hand. Highest score when all 13 slots fill wins.
        </p>
        <p className="lobby-disclaimer">
          Unofficial fan-made project. Not affiliated with, endorsed by, or associated with Digital Extremes Ltd. or Warframe. Warframe is a trademark of Digital Extremes Ltd.
        </p>
      </div>

      {wager && (
        <StakeModal
          chips={chips}
          confirmLabel={wager === 'bot' ? 'START MATCH' : wager === 'custom' ? 'CREATE ROOM' : 'SEARCH MATCH'}
          lockZero={experimentalP2p}
          onClose={() => setWager(null)}
          onConfirm={confirmWager}
        />
      )}

      {showAuth && (
        <AuthModal
          profile={profile}
          onProfileChange={(next) => { onProfileChange(next); setShowAuth(false) }}
          onLogout={() => { onProfileChange(null); setShowAuth(false) }}
          onClose={() => setShowAuth(false)}
        />
      )}

      {showProfile && profile && (
        <ProfileModal
          profile={profile}
          onClose={() => setShowProfile(false)}
          onProfileChange={(next) => {
            onProfileChange(next)
            if (!next) setShowProfile(false)
          }}
          onOpenStore={() => { setShowProfile(false); setShowStore(true) }}
          onOpenFriends={() => { setShowProfile(false); setShowFriends(true) }}
        />
      )}

      {showFriends && profile && (
        <FriendsModal
          profile={profile}
          presence={friendPresence}
          inviteRoom={inviteRoom}
          onClose={() => { setShowFriends(false); refreshFriends() }}
          onChanged={refreshFriends}
        />
      )}

      {showStore && (
        <ChipStoreModal
          balance={profile?.chips ?? chips}
          adState={adState}
          onClose={() => setShowStore(false)}
          onGrant={grantChips}
          onAdClaimed={() => setAdState((prev) => ({
            claims: Math.min(prev.claims + 1, 3),
            cooldownUntil: Date.now() + 30_000,
          }))}
        />
      )}

      {showSettings && (
        <SettingsModal
          code={room?.code ?? 'LOBBY'}
          gameMode={gameMode}
          dragOnly={dragOnly}
          onDragOnlyChange={setDragOnlyPref}
          turnTimer={turnTimer}
          onTurnTimerChange={setTurnTimerPref}
          sfxEnabled={soundOn}
          onSfxEnabledChange={setSoundPref}
          chatToastsEnabled={chatToasts}
          onChatToastsEnabledChange={setChatToastsPref}
          experimentalP2pEnabled={experimentalP2p}
          onExperimentalP2pChange={setExperimentalP2pPref}
          onOpenProfile={profile ? () => { setShowSettings(false); setShowProfile(true) } : undefined}
          onClose={() => setShowSettings(false)}
          onLeave={() => { setShowSettings(false); if (screen === 'waiting') void leaveWaiting() }}
          profile={profile}
          onProfileChange={(next) => onProfileChange(next)}
          onLogout={() => onProfileChange(null)}
          transportLabel={transportLabel()}
        />
      )}
    </main>
  )
}
