import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { applyAction, botAction, toRoomView } from '../lib/game/cards'
import { subscribeFriendsPresence, subscribeRoomInvites, type FriendStatus, type RoomInvite } from '../lib/friends'
import { loadProfile, saveProfile } from '../lib/profile/auth'
import { deleteRoom, fetchRoom, saveRoom, subscribeRoom } from '../lib/network/supabase'
import { isCloudAuthEnabled, transportLabel } from '../lib/transport'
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
  const [pendingInvite, setPendingInvite] = useState<RoomInvite | null>(null)
  const [initialLobbyView, setInitialLobbyView] = useState<'home' | 'custom'>('home')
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
    if (!isCloudAuthEnabled || !profile || profile.isGuest) {
      setFriendPresence({})
      return
    }
    const status: FriendStatus = session ? 'in_game' : lobbyStatus
    return subscribeFriendsPresence(profile.id, status, setFriendPresence)
  }, [profile?.id, profile?.isGuest, session, lobbyStatus])

  // Room invites are received globally while signed in to a Cloud account.
  useEffect(() => {
    if (!isCloudAuthEnabled || !profile || profile.isGuest) {
      setIncomingInvite(null)
      return
    }
    return subscribeRoomInvites(profile.id, (invite) => setIncomingInvite(invite))
  }, [profile?.id, profile?.isGuest])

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
    if (!session || session.mode !== 'online' || !isCloudAuthEnabled || session.transport) return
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
      if (session?.mode !== 'online' || session.transport || !isCloudAuthEnabled) return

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
    setInitialLobbyView(nextSession.origin === 'custom' ? 'custom' : 'home')
    // Lobby already created/joined the remote room; App only adopts it here.
    roomRef.current = initial
    setRoom(initial)
    setSession(nextSession)
  }

  const leave = () => {
    const current = roomRef.current
    const activeSession = session
    if (activeSession) setInitialLobbyView(activeSession.origin === 'custom' ? 'custom' : 'home')
    if (activeSession && current) {
      const transport = activeSession.transport
      if (transport) {
        if (activeSession.role === 'spectator') {
          if (activeSession.spectatorId) transport.dispatch({ type: 'leaveSpectator', id: activeSession.spectatorId })
          transport.close()
        } else if (current.status === 'playing' && transport.leave) {
          transport.leave(activeSession.seat, 'left')
        } else {
          transport.close()
        }
      }
      const cloudCleanup = isCloudAuthEnabled && activeSession.mode === 'online' && (Boolean(activeSession.cloudRoom) || !transport)
      if (cloudCleanup) {
        if (activeSession.role === 'spectator' && activeSession.spectatorId) {
          const next = applyAction(current, { type: 'leaveSpectator', id: activeSession.spectatorId })
          if (next !== current) void saveRoom(next, current.revision).catch(() => {})
        } else if (activeSession.role === 'player' && current.status === 'playing') {
          const forfeit = applyAction(current, { type: 'forfeit', seat: activeSession.seat })
          if (forfeit !== current) {
            void saveRoom(forfeit, current.revision)
              .then(async (saved) => {
                if (saved) return
                const fresh = await fetchRoom(activeSession.code).catch(() => null)
                if (!fresh || fresh.status !== 'playing') return
                const retry = applyAction(fresh, { type: 'forfeit', seat: activeSession.seat })
                if (retry !== fresh) await saveRoom(retry, fresh.revision)
              })
              .catch(() => {})
          }
        } else if (activeSession.role === 'player' && current.status === 'waiting' && activeSession.isHost) {
          void deleteRoom(activeSession.code).catch(() => {})
        }
      }
    }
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
    if (!isCloudAuthEnabled) return
    if (session) leave()
    setLobbyStatus('lobby')
    setPendingInvite(invite)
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
      (session.transport
        ? Boolean(session.isHost)
        : isCloudAuthEnabled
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
          pendingInvite={pendingInvite}
          onPendingJoinConsumed={() => setPendingInvite(null)}
          initialView={initialLobbyView}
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
          isCloudRoom={Boolean(session.cloudRoom) || (!session.transport && isCloudAuthEnabled && session.mode === 'online')}
          connectionMode={session.connectionMode}
          transportLabel={transportLabel()}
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
                {incomingInvite.gameMode === 'blind_hand' ? 'BLIND HAND' : 'STANDARD'} · {incomingInvite.playerCount}P · {incomingInvite.transport === 'p2p' ? 'EXPERIMENTAL P2P · 0 STAKE' : `STAKE ◇ ${incomingInvite.bet.toLocaleString()}`}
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
