import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { applyAction, botAction, toRoomView } from '../lib/game/cards'
import { subscribeFriendsPresence, subscribeRoomInvites, type FriendStatus, type RoomInvite } from '../lib/friends'
import { loadProfile, saveProfile } from '../lib/profile/auth'
import { fetchRoom, saveRoom, subscribeRoom } from '../lib/network/supabase'
import { cloudMode, transportLabel } from '../lib/network/transport'
import { AuthModal } from '../components/modals/AuthModal'
import { GameTable } from '../features/table/GameTable'
import { Lobby } from '../features/lobby/Lobby'
import type { GameAction, Profile, RoomState, Session, Seat } from '../types/game'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [room, setRoom] = useState<RoomState | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [error, setError] = useState('')
  const [uiBlocked, setUiBlocked] = useState(false)
  const [disconnected, setDisconnected] = useState(false)
  const [lobbyStatus, setLobbyStatus] = useState<'lobby' | 'searching'>('lobby')
  const [friendPresence, setFriendPresence] = useState<Record<string, FriendStatus>>({})
  const [incomingInvite, setIncomingInvite] = useState<RoomInvite | null>(null)
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(null)
  const roomRef = useRef<RoomState | null>(null)
  const profileRef = useRef<Profile | null>(null)
  const chipsRef = useRef<number | null>(null)

  useEffect(() => { roomRef.current = room }, [room])
  useEffect(() => { profileRef.current = profile }, [profile])

  useEffect(() => {
    void loadProfile()
      .then((loaded) => {
        if (!loaded) return
        profileRef.current = loaded
        setProfile(loaded)
      })
      .catch(() => setProfile(null))
      .finally(() => setAuthReady(true))
  }, [])

  // Lobby presence powers friend online status across devices (Cloud mode).
  useEffect(() => {
    if (!cloudMode || !profile || profile.isGuest) {
      setFriendPresence({})
      return
    }
    const status: FriendStatus = session ? 'in_game' : lobbyStatus
    return subscribeFriendsPresence(profile.id, status, setFriendPresence)
  }, [cloudMode, profile?.id, profile?.isGuest, session, lobbyStatus])

  // Room invites are received globally while signed in to a Cloud account.
  useEffect(() => {
    if (!cloudMode || !profile || profile.isGuest) {
      setIncomingInvite(null)
      return
    }
    return subscribeRoomInvites(profile.id, (invite) => setIncomingInvite(invite))
  }, [cloudMode, profile?.id, profile?.isGuest])

  useEffect(() => {
    if (!session?.transport) return
    const stop = session.transport.onState((incoming) => {
      if ((roomRef.current?.revision ?? 0) > incoming.revision) return
      roomRef.current = incoming
      setRoom(incoming)
    })
    session.transport.onDisconnect(() => setDisconnected(true))
    return () => { stop?.() }
  }, [session])

  useEffect(() => {
    if (!session || session.mode !== 'online' || !cloudMode || session.transport) return
    let active = true
    const apply = (incoming: RoomState) => {
      if ((roomRef.current?.revision ?? 0) > incoming.revision) return
      roomRef.current = incoming
      setRoom(incoming)
    }
    const stop = subscribeRoom(session.code, apply)
    // Catch any opponent update that landed while the match was being paired/handed off.
    void fetchRoom(session.code).then((fresh) => { if (active && fresh) apply(fresh) }).catch(() => {})
    return () => { active = false; stop() }
  }, [session])

  const commit = useCallback(
    async (action: GameAction) => {
      const current = roomRef.current
      if (!current || session?.role === 'spectator') return
      if (session?.mode === 'online' && session.transport) {
        const next = session.transport.dispatch(action)
        if (next && (roomRef.current?.revision ?? 0) <= next.revision) {
          roomRef.current = next
          setRoom(next)
        }
        return
      }
      const next = applyAction(current, action)
      if (next === current) return
      roomRef.current = next
      setRoom(next)
      if (session?.mode !== 'online' || !cloudMode) return

      const saved = await saveRoom(next, current.revision)
      if (saved) return

      // Opponent committed first: rebase this action onto the newest state.
      const fresh = await fetchRoom(session.code)
      if (!fresh) return
      const rebased = applyAction(fresh, action)
      if (rebased !== fresh) {
        roomRef.current = rebased
        setRoom(rebased)
        await saveRoom(rebased, fresh.revision)
      } else {
        roomRef.current = fresh
        setRoom(fresh)
      }
    },
    [session],
  )

  const act = useCallback(
    (action: GameAction) => {
      void commit(action).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Sync failed'))
    },
    [commit],
  )

  useEffect(() => {
    if (!session || session.role === 'spectator' || !(session.mode === 'local' || session.isHost) || uiBlocked || !room || room.status !== 'playing') return
    const botSeat = room.players.findIndex((player, index) => player.isBot && index === room.turn) as Seat
    if (botSeat < 0) return
    // 900ms thinking delay so the opponent's move and animations stay legible.
    const timer = window.setTimeout(() => {
      const action = botAction(room, botSeat)
      if (action) act(action)
    }, 900)
    return () => window.clearTimeout(timer)
  }, [room, session, act, uiBlocked])

  useEffect(() => { chipsRef.current = null }, [session?.code, session?.seat])

  // Chip grants changed the room copy; persist the new balance to the profile.
  useEffect(() => {
    if (!session || session.role === 'spectator' || !room || !profile) return
    const chips = room.players[session.seat]?.chips
    if (chips === undefined) return
    if (chipsRef.current === null || chips === chipsRef.current) {
      chipsRef.current = chips
      return
    }
    chipsRef.current = chips
    if (chips === profile.chips) return
    const base = profileRef.current ?? profile
    void saveProfile({ ...base, chips })
      .then((updated) => { profileRef.current = updated; setProfile(updated) })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not save chips'))
  }, [session?.code, session?.seat, room?.players, profile?.id])

  const start = (nextSession: Session, initial: RoomState) => {
    setError('')
    setDisconnected(false)
    // Lobby already created/joined the remote room; App only adopts it here.
    roomRef.current = initial
    setRoom(initial)
    setSession(nextSession)
  }

  const leave = () => {
    const current = roomRef.current
    if (session?.role === 'spectator' && session.spectatorId && current) {
      if (session.transport) session.transport.dispatch({ type: 'leaveSpectator', id: session.spectatorId })
      else if (cloudMode) void saveRoom(applyAction(current, { type: 'leaveSpectator', id: session.spectatorId }))
    }
    session?.transport?.close()
    setSession(null)
    setRoom(null)
    roomRef.current = null
    chipsRef.current = null
    setUiBlocked(false)
    setDisconnected(false)
    setError('')
    setLobbyStatus('lobby')
  }

  const acceptInvite = () => {
    const invite = incomingInvite
    if (!invite) return
    setIncomingInvite(null)
    if (!cloudMode) return
    if (session) leave()
    setLobbyStatus('lobby')
    setPendingJoinCode(invite.code)
  }

  const changeProfile = (next: Profile | null) => {
    profileRef.current = next
    setProfile(next)
    chipsRef.current = null
  }

  const authGate = authReady && !profile && (
    <AuthModal profile={null} onProfileChange={changeProfile} onLogout={() => changeProfile(null)} />
  )
  const currentPlayer = room ? room.players[room.turn] : undefined
  const timeoutAuthority = Boolean(
    session && room && session.role !== 'spectator' && (
      session.mode === 'local' ||
      (cloudMode
        ? session.seat === room.turn || (Boolean(currentPlayer?.isBot) && Boolean(session.isHost))
        : Boolean(session.isHost))
    ),
  )

  return (
    <>
      {!session || !room ? (
        <Lobby
          profile={profile}
          onProfileChange={changeProfile}
          onStart={start}
          pendingJoinCode={pendingJoinCode}
          onPendingJoinConsumed={() => setPendingJoinCode(null)}
          onStatusChange={setLobbyStatus}
          friendPresence={friendPresence}
        />
      ) : (
        <GameTable
          state={toRoomView(room, session.role === 'spectator' ? 'spectator' : session.seat)}
          seat={session.seat}
          role={session.role}
          chatTransport={session.transport}
          initialChat={session.chat ?? room.chat}
          playerId={session.role === 'spectator' && session.spectatorId ? session.spectatorId : session.playerId}
          onAction={act}
          onUiBlockedChange={setUiBlocked}
          onLeave={leave}
          profile={profile}
          onProfileChange={(next) => { profileRef.current = next; setProfile(next) }}
          onLogout={() => changeProfile(null)}
          isOnline={session.mode === 'online'}
          isCustom={Boolean(session.custom)}
          transportLabel={transportLabel}
          disconnected={disconnected}
          timeoutAuthority={timeoutAuthority}
          friendPresence={friendPresence}
        />
      )}
      <AnimatePresence>
        {incomingInvite && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="invite-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Room invite"
          >
            <motion.div initial={{ scale: 0.9, y: 18 }} animate={{ scale: 1, y: 0 }} className="invite-toast panel-frame">
              <p className="invite-kicker">INCOMING ROOM INVITE</p>
              <p className="invite-copy">
                <strong>{incomingInvite.fromName}</strong> invited you to room <strong>{incomingInvite.code}</strong>
              </p>
              <p className="invite-meta">
                {incomingInvite.gameMode === 'blind_hand' ? 'BLIND HAND' : 'STANDARD'} · {incomingInvite.playerCount}P · STAKE ◇ {incomingInvite.bet.toLocaleString()}
              </p>
              <div className="invite-actions">
                <button className="action-button" onClick={acceptInvite}>JOIN</button>
                <button className="ghost-button" onClick={() => setIncomingInvite(null)}>DECLINE</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {authGate}
      {error && <p className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded bg-red-950/90 px-4 py-2 font-rajdhani text-sm text-red-200">{error}</p>}
    </>
  )
}
