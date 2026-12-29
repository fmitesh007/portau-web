import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import type { GameMode, Profile } from '../../types/game'
import {
  FRIENDS_TABLE_MISSING_MESSAGE,
  cloudFriendsEnabled,
  fetchFriends,
  readLocalFriends,
  removeLocalFriend,
  respondFriendRequest,
  sendFriendRequest,
  sendRoomInvite,
  type Friend,
  type FriendSnapshot,
  type FriendStatus,
} from '../../lib/friends'

type InviteRoom = { code: string; gameMode: GameMode; playerCount: number; bet: number; transport: 'p2p' | 'cloud' }

type Props = {
  profile: Profile
  presence?: Record<string, FriendStatus>
  inviteRoom?: InviteRoom
  onClose: () => void
  onChanged?: () => void
}

const EMPTY: FriendSnapshot = { friends: [], incoming: [], outgoing: 0 }

function statusLabel(status: FriendStatus | undefined): string {
  if (status === 'in_game') return 'IN GAME'
  if (status === 'searching') return 'SEARCHING'
  if (status === 'lobby') return 'IN LOBBY'
  return 'OFFLINE'
}

export function FriendsModal({ profile, presence = {}, inviteRoom, onClose, onChanged }: Props) {
  const cloud = cloudFriendsEnabled(profile)
  const [snapshot, setSnapshot] = useState<FriendSnapshot>(EMPTY)
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [inviting, setInviting] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loadError, setLoadError] = useState('')
  const [tableMissing, setTableMissing] = useState(false)
  const [localFriends, setLocalFriends] = useState(() => readLocalFriends())

  const load = async () => {
    try {
      const next = await fetchFriends(profile)
      setSnapshot(next)
      setLoadError('')
      setTableMissing(false)
      if (!cloud) setLocalFriends(readLocalFriends())
    } catch (err) {
      // Transient refresh failure keeps the last good list on screen.
      const message = err instanceof Error ? err.message : err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
      if (message === FRIENDS_TABLE_MISSING_MESSAGE) {
        setTableMissing(true)
        setLoadError('')
      } else {
        setLoadError(message || 'Could not load friends')
      }
    }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load() }, cloud ? 6000 : 3000)
    return () => window.clearInterval(timer)
  }, [profile.id, profile.username, profile.isGuest, cloud])

  const changed = () => {
    onChanged?.()
  }

  const addFriend = async () => {
    if (tableMissing) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result = await sendFriendRequest(profile, username)
      setUsername('')
      setNotice(
        result === 'local' ? 'Added to your local friends list'
          : result === 'accepted' ? 'Friend request accepted — you are now friends'
            : 'Friend request sent',
      )
      await load()
      changed()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not add friend'
      if (message === FRIENDS_TABLE_MISSING_MESSAGE) {
        setTableMissing(true)
        setError('')
      } else {
        setError(message)
      }
    } finally {
      setBusy(false)
    }
  }

  const respond = async (requestId: string, accept: boolean) => {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await respondFriendRequest(profile, requestId, accept)
      setNotice(accept ? 'Friend request accepted' : 'Friend request declined')
      await load()
      changed()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update request'
      if (message === FRIENDS_TABLE_MISSING_MESSAGE) {
        setTableMissing(true)
        setError('')
      } else {
        setError(message)
      }
    } finally {
      setBusy(false)
    }
  }

  const invite = async (friend: Friend) => {
    if (!inviteRoom) return
    setError('')
    setNotice('')
    setInviting(friend.profileId)
    try {
      await sendRoomInvite(friend.profileId, {
        type: 'room-invite',
        fromName: profile.username,
        code: inviteRoom.code,
        transport: inviteRoom.transport,
        gameMode: inviteRoom.gameMode,
        playerCount: inviteRoom.playerCount,
        bet: inviteRoom.bet,
      })
      setNotice(`Invite sent to ${friend.username}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send invite')
    } finally {
      setInviting(null)
    }
  }

  const removeLocal = (id: string) => {
    setLocalFriends(removeLocalFriend(id))
    changed()
  }

  const cloudFriends = snapshot.friends

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Friends"
      className="store-backdrop friends-backdrop fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <motion.div
        initial={{ scale: 0.94, y: 18 }}
        animate={{ scale: 1, y: 0 }}
        className="friends-panel"
      >
        <header className="friends-header">
          <p className="friends-title">FRIENDS</p>
          <button className="store-close" onClick={onClose} aria-label="Close friends">✕</button>
        </header>

        <div className="friends-body">
          {error && <p className="profile-message is-error" role="alert">{error}</p>}
          {loadError && !tableMissing && <p className="profile-message is-error" role="alert">{loadError}</p>}
          {tableMissing && <p className="friends-setup-note" role="status">{FRIENDS_TABLE_MISSING_MESSAGE}</p>}
          {notice && <p className="profile-message is-notice" role="status">{notice}</p>}

          <section className="friends-section">
            <p className="store-section-title">ADD FRIEND</p>
            <div className="friends-add-row">
              <input
                className="field-input"
                value={username}
                maxLength={20}
                onChange={(event) => setUsername(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !busy && !tableMissing) void addFriend() }}
                placeholder="Tenno username"
                aria-label="Friend username"
              />
              <button className="store-button" disabled={busy || !username.trim() || tableMissing} onClick={() => void addFriend()}>ADD FRIEND</button>
            </div>
          </section>

          {cloud && snapshot.incoming.length > 0 && (
            <section className="friends-section">
              <p className="store-section-title">REQUESTS ({snapshot.incoming.length})</p>
              <div className="friends-list">
                {snapshot.incoming.map((request) => (
                  <div key={request.id} className="friends-row">
                    <span className="friends-name">{request.username}</span>
                    <div className="friends-row-actions">
                      <button className="store-button" disabled={busy} onClick={() => void respond(request.id, true)}>ACCEPT</button>
                      <button className="ghost-button" disabled={busy} onClick={() => void respond(request.id, false)}>DECLINE</button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="friends-section">
            <p className="store-section-title">{cloud ? `FRIENDS (${cloudFriends.filter((friend) => presence[friend.profileId]).length}/${cloudFriends.length} ONLINE)` : `LOCAL FRIENDS (${localFriends.length})`}</p>
            {cloud ? (
              cloudFriends.length === 0 ? (
                <p className="friends-empty">No friends yet. Add a Tenno by username.</p>
              ) : (
                <div className="friends-list">
                  {cloudFriends.map((friend) => {
                    const online = Boolean(presence[friend.profileId])
                    const status = presence[friend.profileId]
                    return (
                      <div key={friend.id} className="friends-row">
                        <div className="friends-identity">
                          <span className={`friends-status-dot ${online ? 'is-online' : ''}`} aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="friends-name">{friend.username}</p>
                            <p className={`friends-status ${online ? 'is-online' : ''}`}>{statusLabel(status)}</p>
                          </div>
                        </div>
                        <button
                          className="store-button friends-invite-button"
                          disabled={!online || !inviteRoom || inviting === friend.profileId}
                          title={!inviteRoom ? 'Open a room to invite friends' : !online ? 'Friend is offline' : `Invite to ${inviteRoom.code}`}
                          onClick={() => void invite(friend)}
                        >
                          {inviting === friend.profileId ? 'SENDING...' : inviteRoom ? 'INVITE' : 'INVITE TO ROOM'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )
            ) : localFriends.length === 0 ? (
              <p className="friends-empty">No local friends yet. Add a username to keep a device-local list.</p>
            ) : (
              <div className="friends-list">
                {localFriends.map((friend) => (
                  <div key={friend.id} className="friends-row">
                    <div className="friends-identity">
                      <span className="friends-status-dot is-online" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="friends-name">{friend.username}</p>
                        <p className="friends-status">LOCAL LIST</p>
                      </div>
                    </div>
                    <button className="ghost-button" onClick={() => removeLocal(friend.id)}>REMOVE</button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {inviteRoom && (
            <p className="friends-note">
              Your room: <strong>{inviteRoom.code}</strong> · {inviteRoom.gameMode === 'blind_hand' ? 'BLIND HAND' : 'STANDARD'} · {inviteRoom.transport === 'p2p' ? 'EXPERIMENTAL P2P · 0 STAKE' : `STAKE ◇ ${inviteRoom.bet.toLocaleString()}`}
            </p>
          )}
        </div>
      </motion.div>
    </motion.div>
  )
}
