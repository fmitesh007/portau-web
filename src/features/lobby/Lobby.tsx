import { useEffect, useRef, useState } from 'react'
import { applyAction, createRoom, makeCode, reconcileBet, STARTING_CHIPS } from '../../lib/game/cards'
import {
  deleteQueueEntry,
  deleteRoom,
  deleteStalePublicRooms,
  fetchRoom,
  findPublicRoom,
  insertRoom,
  removeFromQueue,
  saveRoom,
  subscribeRoom,
  supabaseEnabled,
} from '../../lib/network/supabase'
import { createP2PHost, createP2PQuickHost, joinP2P, joinP2PQuick, PEER_ID_UNAVAILABLE } from '../../lib/network/p2p'
import { cloudMode, transportLabel } from '../../lib/network/transport'
import type { GameMode, GameTransport, Profile, RoomState, Session } from '../../types/game'
import { AvatarFrame } from '../../components/ui/AvatarFrame'
import { AuthModal } from '../../components/modals/AuthModal'
import { FullscreenButton } from '../../components/ui/FullscreenButton'
import { StakeModal } from '../../components/modals/StakeModal'

type Props = {
  profile: Profile | null
  onProfileChange: (profile: Profile | null) => void
  onStart: (session: Session, room: RoomState) => void
}

type Screen = 'modes' | 'custom' | 'waiting' | 'searching'
type CustomTab = 'create' | 'join'

const savedMode = (): GameMode => (localStorage.getItem('portau.gamemode') === 'blind_hand' ? 'blind_hand' : 'standard')
const roomId = (code: string) => `portau-room-${code}`
const quickId = (mode: GameMode) => `portau-qm-${mode}`
const ROOM_NOT_FOUND = 'Room not found or already started'
const NOT_ENOUGH_CHIPS = "Not enough chips for this room's stake"
type WagerKind = 'bot' | 'custom' | 'quick'

export function Lobby({ profile, onProfileChange, onStart }: Props) {
  const [screen, setScreen] = useState<Screen>('modes')
  const [customTab, setCustomTab] = useState<CustomTab>('create')
  const [gameMode, setGameMode] = useState<GameMode>(savedMode)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [bet, setBet] = useState(0)
  const [wager, setWager] = useState<WagerKind | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  const [room, setRoom] = useState<RoomState | null>(null)
  const [copied, setCopied] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  const unsubscribe = useRef<(() => void) | null>(null)
  const queueId = useRef<string | null>(null)
  const started = useRef(false)
  const roomRef = useRef<RoomState | null>(null)
  const p2pRef = useRef<GameTransport | null>(null)

  useEffect(() => { roomRef.current = room }, [room])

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

  const selectMode = (next: GameMode) => {
    setGameMode(next)
    localStorage.setItem('portau.gamemode', next)
  }

  const startLocal = (amount: number) => {
    const roomCode = makeCode()
    const fresh = createRoom(roomCode, [playerName, 'CEPHALON HONRA'], gameMode, [chips, Math.max(STARTING_CHIPS, amount)], false, amount)
    fresh.players[0] = { ...fresh.players[0], ...identity, isBot: false }
    fresh.players[1] = { ...fresh.players[1], isBot: true }
    setError('')
    onStart({ code: roomCode, seat: 0, mode: 'local', name: playerName, playerId }, fresh)
  }

  const watchHostMatch = (transport: GameTransport) => {
    transport.onState((incoming) => {
      if (started.current) return
      if (incoming.players[1].name && incoming.status === 'playing') {
        started.current = true
        onStart({ code: incoming.code, seat: 0, mode: 'online', name: playerName, playerId, transport }, incoming)
      }
    })
  }

  const createCustom = async (amount: number) => {
    setBusy(true)
    setError('')
    try {
      const roomCode = makeCode()
      const fresh = createRoom(roomCode, [playerName, ''], gameMode, [chips, Math.max(STARTING_CHIPS, amount)], false, amount)
      fresh.players[0] = { ...fresh.players[0], ...identity }
      started.current = false
      roomRef.current = fresh
      setRoom(fresh)
      setCopied(false)
      if (cloudMode) {
        await insertRoom(fresh, false)
      } else {
        const transport = await createP2PHost(roomId(roomCode), fresh)
        p2pRef.current = transport
        watchHostMatch(transport)
      }
      setScreen('waiting')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the room')
    } finally {
      setBusy(false)
    }
  }

  const joinExisting = async (rawCode: string, preferredBet?: number): Promise<{ session: Session; room: RoomState }> => {
    const target = rawCode.trim().toUpperCase()
    if (!/^[A-Z]{4}$/.test(target)) throw new Error(ROOM_NOT_FOUND)
    const remote = await fetchRoom(target)
    if (!remote || remote.status !== 'waiting' || remote.players[1].name) throw new Error(ROOM_NOT_FOUND)
    const agreed = reconcileBet(remote.bet, remote.players[0].chips, preferredBet ?? remote.bet, chips)
    const joined = applyAction(remote, { type: 'joinP2P', seat: 1, ...identity, chips, bet: agreed })
    if (joined === remote) throw new Error(ROOM_NOT_FOUND)
    if (!(await saveRoom(joined, remote.revision))) throw new Error('Room changed while joining. Try again.')
    return {
      session: { code: target, seat: 1, mode: 'online', name: playerName, playerId, baseRevision: joined.revision },
      room: joined,
    }
  }

  const joinCustom = async () => {
    setBusy(true)
    setError('')
    try {
      const target = code.trim().toUpperCase()
      if (!/^[A-Z]{4}$/.test(target)) throw new Error(ROOM_NOT_FOUND)
      if (cloudMode) {
        const joined = await joinExisting(target)
        onStart(joined.session, joined.room)
        return
      }
      const { transport, state } = await joinP2P(roomId(target), identity)
      started.current = true
      p2pRef.current = null
      onStart({ code: target, seat: 1, mode: 'online', name: playerName, playerId, transport }, state)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join the room')
    } finally {
      setBusy(false)
    }
  }

  const startWithBot = async () => {
    const current = roomRef.current
    if (!current) return
    if (chips < (current.bet ?? 0)) { setError(NOT_ENOUGH_CHIPS); return }
    setBusy(true)
    setError('')
    try {
      const joined = applyAction(current, { type: 'join', seat: 1, name: 'CEPHALON HONRA' })
      const next: RoomState = {
        ...joined,
        players: [joined.players[0], { ...joined.players[1], isBot: true }],
      }
      if (cloudMode) {
        await saveRoom(next, current.revision)
      } else {
        p2pRef.current?.setState?.(next)
        p2pRef.current?.close()
        p2pRef.current = null
      }
      started.current = true
      unsubscribe.current?.()
      onStart({ code: next.code, seat: 0, mode: 'local', name: playerName, playerId, baseRevision: next.revision }, next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the match')
    } finally {
      setBusy(false)
    }
  }

  const startQuick = async (amount: number) => {
    setBusy(true)
    setError('')
    setElapsed(0)
    started.current = false
    try {
      if (cloudMode) {
        if (!supabaseEnabled) return
        const existing = await findPublicRoom(gameMode)
        if (existing) {
          const joined = await joinExisting(existing.code, amount)
          onStart(joined.session, joined.room)
          return
        }
        const roomCode = makeCode()
        const fresh = createRoom(roomCode, [playerName, ''], gameMode, [chips, Math.max(STARTING_CHIPS, amount)], true, amount)
        fresh.players[0] = { ...fresh.players[0], ...identity }
        await insertRoom(fresh, true)
        roomRef.current = fresh
        setRoom(fresh)
        setScreen('searching')
        return
      }

      const id = quickId(gameMode)
      try {
        const transport = await createP2PQuickHost(id, identity, gameMode, amount)
        p2pRef.current = transport
        watchHostMatch(transport)
        roomRef.current = null
        setRoom(null)
        setScreen('searching')
      } catch (err) {
        if (!(err instanceof Error) || err.message !== PEER_ID_UNAVAILABLE) throw err
        // Shared ID taken: become the joiner instead of reporting a failed search.
        const { transport, state } = await joinP2PQuick(id, { ...identity, preferredBet: amount })
        started.current = true
        p2pRef.current = transport
        onStart({ code: state.code, seat: 1, mode: 'online', name: playerName, playerId, transport }, state)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start matchmaking')
    } finally {
      setBusy(false)
    }
  }

  const cancelSearch = async () => {
    started.current = true
    unsubscribe.current?.()
    unsubscribe.current = null
    if (cloudMode) {
      try {
        if (queueId.current) await deleteQueueEntry(queueId.current)
        else await removeFromQueue(queueProfileId)
        if (roomRef.current) await deleteRoom(roomRef.current.code)
        await deleteStalePublicRooms()
      } catch {
        // Best-effort cleanup: the room is no longer used by this client.
      }
    } else {
      p2pRef.current?.close()
      p2pRef.current = null
    }
    queueId.current = null
    roomRef.current = null
    setRoom(null)
    setError('')
    setScreen('modes')
  }

  const leaveWaiting = async () => {
    unsubscribe.current?.()
    unsubscribe.current = null
    if (cloudMode) {
      if (roomRef.current) {
        try { await deleteRoom(roomRef.current.code) } catch { /* ignore cleanup failure */ }
      }
      void deleteStalePublicRooms()
    } else {
      p2pRef.current?.close()
      p2pRef.current = null
    }
    roomRef.current = null
    setRoom(null)
    setError('')
    setScreen('modes')
  }

  const fallbackToBot = async () => {
    await cancelSearch()
    startLocal(bet)
  }

  const confirmWager = (amount: number) => {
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

  // Cloud host/matchmaking listener: transition to the table when seat 1 joins.
  useEffect(() => {
    if (!cloudMode || (screen !== 'waiting' && screen !== 'searching') || !room) return
    started.current = false
    const stop = subscribeRoom(room.code, (incoming) => {
      if (started.current) return
      if (incoming.players[1].name && incoming.status === 'playing') {
        started.current = true
        stop()
        onStart({ code: incoming.code, seat: 0, mode: 'online', name: playerName, playerId, baseRevision: incoming.revision }, incoming)
      }
    })
    unsubscribe.current = stop
    return () => { stop(); unsubscribe.current = null }
  }, [screen, room?.code])

  // Cloud quick-match pairing: the lower room code is the host.
  useEffect(() => {
    if (!cloudMode || screen !== 'searching' || !room) return
    const poll = async () => {
      if (started.current) return
      try {
        const found = await findPublicRoom(gameMode, room.code)
        if (found && found.code < room.code && !found.players[1].name) {
          const joined = await joinExisting(found.code, bet)
          started.current = true
          unsubscribe.current?.()
          onStart(joined.session, joined.room)
        }
      } catch {
        // Keep searching; transient read failures are not fatal.
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 1000)
    return () => window.clearInterval(timer)
  }, [screen, room?.code, gameMode, bet])

  useEffect(() => {
    if (screen !== 'searching') return
    const begin = Date.now()
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - begin) / 1000)), 250)
    return () => window.clearInterval(timer)
  }, [screen])

  useEffect(() => () => {
    unsubscribe.current?.()
    p2pRef.current?.close()
    if (queueId.current) void deleteQueueEntry(queueId.current)
    if (cloudMode) void deleteStalePublicRooms()
  }, [])

  const modeLabel = gameMode === 'blind_hand' ? 'BLIND HAND' : 'STANDARD'
  const modeBadge = <p className={`lobby-mode-badge ${gameMode === 'blind_hand' ? 'is-blind' : ''}`}>MODE: {modeLabel}</p>

  return (
    <main className="lobby-root void-bg flex h-[100dvh] max-h-[100dvh] min-h-[100dvh] items-center justify-center overflow-y-auto p-3 sm:p-6">
      <div className="lobby-panel panel-frame relative w-full max-w-2xl p-6 text-center sm:p-8">
        <div className="lobby-header flex items-center justify-between gap-4">
          <div className="lobby-title-block text-left">
            <p className="lobby-kicker font-rajdhani text-xs tracking-[0.5em] text-cyan-300/70">WARFRAME-STYLE CARD DUEL</p>
            <h1 className="lobby-title font-chakra text-4xl font-bold tracking-[0.25em] text-transparent bg-clip-text bg-gradient-to-b from-white via-cyan-100 to-cyan-500 drop-shadow-[0_0_18px_#00d8ff66] sm:text-5xl">
              PORTAU
            </h1>
            <p className={`transport-badge ${cloudMode ? '' : 'is-p2p'}`}>{transportLabel}</p>
          </div>
          <div className="lobby-account">
            <AvatarFrame variant="cyan" className="h-10 w-10" glyphId={profile?.glyphId} avatarUrl={profile?.avatarUrl} />
            <div className="text-left">
              <p className="font-rajdhani text-xs tracking-widest text-white/80">{profile?.username || 'GUEST'}</p>
              <p className="font-rajdhani text-[10px] tracking-widest text-cyan-200/60">{(profile?.chips ?? STARTING_CHIPS).toLocaleString()} CHIPS</p>
            </div>
            <button className="ghost-button" onClick={() => setShowAuth(true)}>SIGN IN / PROFILE</button>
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
              <span className="lobby-card-copy">Create a private room or join a friend with a 4-letter code.</span>
              <span className="action-button mt-3 w-full">CUSTOM LOBBY</span>
            </button>
            <button className="lobby-card" onClick={() => setWager('quick')}>
              <span className="lobby-card-index">03</span>
              <span className="lobby-card-title">ONLINE QUICK MATCH</span>
              <span className="lobby-card-copy">
                {cloudMode ? 'Paired automatically with the next waiting Tenno.' : 'Peer-to-peer matchmaking. No setup needed.'}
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
                  <input className="field-input" value={name} maxLength={16} onChange={(event) => setName(event.target.value)} placeholder="Enter username" />
                </label>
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
                <button className="action-button w-full" disabled={busy} onClick={() => void joinCustom()}>JOIN ROOM</button>
              )}
              <button className="ghost-button" onClick={() => { setScreen('modes'); setError('') }}>BACK TO MODES</button>
            </div>
          </div>
        )}

        {screen === 'waiting' && room && (
          <div className="lobby-compact-section mt-6">
            <p className="font-rajdhani text-xs tracking-[0.4em] text-cyan-200/70">WAITING FOR OPPONENT...</p>
            <p className="lobby-room-code">{room.code}</p>
            <button className="ghost-button" onClick={copyCode}>{copied ? 'COPIED' : 'COPY'}</button>
            {modeBadge}
            <p className={`lobby-mode-badge ${(room.bet ?? 0) > 0 ? 'is-blind' : ''}`}>STAKE: ◇ {(room.bet ?? 0).toLocaleString()}</p>
            <div className="lobby-players mt-6">
              <div className="lobby-player">
                <AvatarFrame variant="cyan" className="h-12 w-12" glyphId={room.players[0].glyphId} avatarUrl={room.players[0].avatarUrl} />
                <div className="text-left">
                  <p className="font-rajdhani text-xs tracking-widest text-white/45">HOST</p>
                  <p className="font-chakra tracking-widest text-white">{room.players[0].name}</p>
                </div>
              </div>
              <div className="lobby-player">
                <AvatarFrame variant="silver" className="h-12 w-12" glyphId={room.players[1].glyphId} avatarUrl={room.players[1].avatarUrl} />
                <div className="text-left">
                  <p className="font-rajdhani text-xs tracking-widest text-white/45">OPPONENT</p>
                  <p className="font-chakra tracking-widest text-white/60">{room.players[1].name || 'WAITING...'}</p>
                </div>
              </div>
            </div>
            {error && <p className="mt-4 font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button className="action-button" disabled={busy} onClick={() => void startWithBot()}>START WITH CEPHALON HONRA</button>
              <button className="ghost-button" onClick={() => void leaveWaiting()}>LEAVE ROOM</button>
            </div>
          </div>
        )}

        {screen === 'searching' && (
          <div className="lobby-compact-section mt-6">
            <div className="search-radar" aria-hidden="true"><span /><span /><span /></div>
            <p className="mt-6 font-chakra text-lg tracking-[0.25em] text-cyan-200">SEARCHING FOR OPPONENT...</p>
            <p className="font-rajdhani text-xs tracking-widest text-white/45">{elapsed}s · MODE: {modeLabel} · STAKE: ◇ {bet.toLocaleString()} · {transportLabel}</p>
            {error && <p className="mt-4 font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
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
    </main>
  )
}
