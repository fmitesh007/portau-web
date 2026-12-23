import { useCallback, useEffect, useRef, useState } from 'react'
import { applyAction, botAction, toRoomView } from '../lib/game/cards'
import { loadProfile, saveProfile } from '../lib/profile/auth'
import { fetchRoom, saveRoom, subscribeRoom } from '../lib/network/supabase'
import { cloudMode, transportLabel } from '../lib/network/transport'
import { AuthModal } from '../components/modals/AuthModal'
import { GameTable } from '../features/table/GameTable'
import { Lobby } from '../features/lobby/Lobby'
import type { GameAction, Profile, RoomState, Session } from '../types/game'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [room, setRoom] = useState<RoomState | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [error, setError] = useState('')
  const [uiBlocked, setUiBlocked] = useState(false)
  const [disconnected, setDisconnected] = useState(false)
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

  useEffect(() => {
    if (!session?.transport) return
    session.transport.onState((incoming) => {
      if ((roomRef.current?.revision ?? 0) > incoming.revision) return
      roomRef.current = incoming
      setRoom(incoming)
    })
    session.transport.onDisconnect(() => setDisconnected(true))
  }, [session])

  useEffect(() => {
    if (!session || session.mode !== 'online' || !cloudMode || session.transport) return
    return subscribeRoom(session.code, (incoming) => {
      if ((roomRef.current?.revision ?? 0) > incoming.revision) return
      roomRef.current = incoming
      setRoom(incoming)
    })
  }, [session])

  const commit = useCallback(
    async (action: GameAction) => {
      const current = roomRef.current
      if (!current) return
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
    if (!session || session.mode !== 'local' || uiBlocked || !room || room.status !== 'playing' || room.turn !== 1) return
    // 900ms thinking delay so the opponent's move and animations stay legible.
    const timer = window.setTimeout(() => {
      const action = botAction(room)
      if (action) act(action)
    }, 900)
    return () => window.clearTimeout(timer)
  }, [room, session, act, uiBlocked])

  useEffect(() => { chipsRef.current = null }, [session?.code, session?.seat])

  // Chip grants changed the room copy; persist the new balance to the profile.
  useEffect(() => {
    if (!session || !room || !profile) return
    const chips = room.players[session.seat].chips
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
    session?.transport?.close()
    setSession(null)
    setRoom(null)
    roomRef.current = null
    chipsRef.current = null
    setUiBlocked(false)
    setDisconnected(false)
    setError('')
  }

  const changeProfile = (next: Profile | null) => {
    profileRef.current = next
    setProfile(next)
    chipsRef.current = null
  }

  const authGate = authReady && !profile && (
    <AuthModal profile={null} onProfileChange={changeProfile} onLogout={() => changeProfile(null)} />
  )

  return (
    <>
      {!session || !room ? (
        <Lobby profile={profile} onProfileChange={changeProfile} onStart={start} />
      ) : (
        <GameTable
          state={toRoomView(room, session.seat)}
          seat={session.seat}
          onAction={act}
          onUiBlockedChange={setUiBlocked}
          onLeave={leave}
          playerId={session.playerId}
          profile={profile}
          onProfileChange={(next) => { profileRef.current = next; setProfile(next) }}
          onLogout={() => changeProfile(null)}
          isOnline={session.mode === 'online'}
          transportLabel={transportLabel}
          disconnected={disconnected}
        />
      )}
      {authGate}
      {error && <p className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded bg-red-950/90 px-4 py-2 font-rajdhani text-sm text-red-200">{error}</p>}
    </>
  )
}
