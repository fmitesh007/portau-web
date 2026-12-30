import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { RANKS, STARTING_CHIPS, TRADES_PER_TURN, isJoker, playableCards, rankIndex, scoreForSlot, visibleCards } from '../../lib/game/cards'
import type { ChatMessage, GameAction, GameTransport, PlayerRole, PlayerView, Profile, RoomView, ScoreEvent, Seat, Spectator } from '../../types/game'
import { AvatarFrame } from '../../components/ui/AvatarFrame'
import { Card } from '../../components/ui/Card'
import { ChatPanel, useRoomChat } from '../../components/ui/ChatPanel'
import { ChipStoreModal } from '../../components/modals/ChipStoreModal'
import { DiamondSlot } from '../../components/ui/DiamondSlot'
import { FullscreenButton } from '../../components/ui/FullscreenButton'
import { ProfileModal } from '../../components/modals/ProfileModal'
import { SettingsModal } from '../../components/modals/SettingsModal'
import { TableEnvironment } from '../../components/ui/TableEnvironment'
import { measureRoomPing, sendRoomPingReport, subscribeRoomPings } from '../../lib/network/supabase'
import { FriendsModal } from '../../components/modals/FriendsModal'
import {
  addLocalFriend,
  cloudFriendsEnabled,
  fetchFriends,
  getFriendshipStatus,
  readLocalFriends,
  respondFriendRequest,
  sendFriendRequestById,
  subscribeFriendshipChanges,
  type FriendSnapshot,
  type FriendStatus,
  type FriendshipStatus,
  type IncomingRequest,
} from '../../lib/friends'
import { isSfxEnabled, setSfxEnabled, sfx } from '../../lib/sfx'
import { isCloudAuthEnabled, isExperimentalP2pActive, setExperimentalP2pEnabled } from '../../lib/transport'

type Props = {
  state: RoomView
  seat: Seat
  onAction: (action: GameAction) => void
  onUiBlockedChange?: (blocked: boolean) => void
  onLeave: () => void
  playerId: string
  role?: PlayerRole
  chatTransport?: GameTransport
  initialChat?: ChatMessage[]
  profile?: Profile | null
  onProfileChange?: (profile: Profile | null) => void
  onLogout?: () => void
  isOnline?: boolean
  isCustom?: boolean
  isCloudRoom?: boolean
  connectionMode?: 'p2p' | 'cloud' | 'cloud-fallback'
  transportLabel?: string
  disconnected?: boolean
  // Local, P2P host, or the Cloud current player may fire the turn timeout.
  timeoutAuthority?: boolean
  friendPresence?: Record<string, FriendStatus>
}

type Flash = { text: string; token: number }
type ChipGain = { amount: number; token: number }
type AdState = { claims: number; cooldownUntil: number }
type DragState = { cardId: string; x: number; y: number }
type PointerStart = { cardId: string; startX: number; startY: number; moved: boolean }

const EMPTY_FRIENDS: FriendSnapshot = { friends: [], incoming: [], outgoing: 0, outgoingIds: [] }

const fanAngle = (index: number, total: number) =>
  total <= 1 ? 0 : (index - (total - 1) / 2) * (8 / (total - 1))

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="hud-icon-svg" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 12s3.5-6.2 9.5-6.2S21.5 12 21.5 12s-3.5 6.2-9.5 6.2S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  )
}

function ChatBubbleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="hud-icon-svg" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-8.2L7 21v-3.5H4A1.5 1.5 0 0 1 2.5 16V7A1.5 1.5 0 0 1 4 5.5Z" />
    </svg>
  )
}

function ExitIcon() {
  return (
    <svg viewBox="0 0 24 24" className="hud-icon-svg" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10" />
      <path d="M9 12h11" />
      <path d="m16 8 4 4-4 4" />
    </svg>
  )
}

function RollingChips({ value }: { value: number }) {
  return (
    <span className="chip-number">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={value}
          initial={{ y: 16, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -16, opacity: 0 }}
          transition={{ duration: 0.32 }}
          className="font-rajdhani text-lg font-bold tracking-wider text-white"
        >
          {value.toLocaleString()}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

type PingTone = 'good' | 'mid' | 'bad' | 'idle'
type PingDisplay = { text: string; tone: PingTone; label: string }

const pingToneFor = (ms: number): PingTone => (ms < 90 ? 'good' : ms <= 160 ? 'mid' : 'bad')

function latencyPing(ms: number): PingDisplay {
  const rounded = Math.max(0, Math.round(ms))
  return { text: `${rounded}ms`, tone: pingToneFor(rounded), label: `${rounded} milliseconds` }
}

function HudPing({ ping, className = '' }: { ping: PingDisplay; className?: string }) {
  return (
    <span className={`hud-ping is-${ping.tone} ${className}`} aria-label={`Latency ${ping.label}`}>
      <span className="hud-ping-dot" aria-hidden="true" /> {ping.text}
    </span>
  )
}

type PlayerHudProps = {
  points: number
  status: 'WAITING' | 'PLAYING' | 'FINISHED'
  active: boolean
  variant: 'silver' | 'cyan'
  name?: string
  position: 'top' | 'bottom'
  seat: Seat
  glyphId?: string
  avatarUrl?: string
  isSelf?: boolean
  ping?: PingDisplay | null
  onClick?: () => void
}

function PlayerHud({ points, status, active, variant, name, position, seat, glyphId, avatarUrl, isSelf = false, ping, onClick }: PlayerHudProps) {
  return (
    <div
      className={`player-hud player-hud--${position} ${onClick ? 'is-clickable' : ''} flex items-center gap-2 sm:gap-3`}
      onClick={onClick}
      onKeyDown={onClick ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onClick()
        }
      } : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? `Open actions for ${name || 'opponent'}` : undefined}
    >
      <AvatarFrame variant={variant} className="player-hud-avatar" active={active} glyphId={glyphId} avatarUrl={avatarUrl} />
      <div className="player-hud-copy">
        <p className="player-hud-name">{isSelf ? `YOU · ${name || 'TENNO'}` : `P${seat + 1} · ${name || 'AWAITING RIVAL'}`}</p>
        <p className="player-hud-points">{points} POINTS</p>
        <p className={`player-hud-status ${active ? 'is-live' : ''}`}>
          <span className="player-hud-state">{status} P{seat + 1}</span>
          {ping && (
            <>
              <span className="player-hud-sep" aria-hidden="true">·</span>
              <HudPing ping={ping} />
            </>
          )}
        </p>
      </div>
    </div>
  )
}

function SquadHand({ state, seat, active, position = 'top', ping, onSelect }: {
  state: RoomView
  seat: Seat
  active: boolean
  position?: 'top' | 'bottom'
  ping?: PingDisplay | null
  onSelect?: () => void
}) {
  const player = state.players[seat]
  const label = (
    <>
      <AvatarFrame variant={active ? 'cyan' : 'silver'} className="squad-hand-avatar" active={active} glyphId={player?.glyphId} avatarUrl={player?.avatarUrl} />
      <span className="squad-seat-pill">P{seat + 1}</span>
      <span className="squad-hand-name">{player?.name || 'WAITING'}</span>
      <span className="squad-hand-points">{state.scores[seat] ?? 0} PTS</span>
      {active && <span className="squad-hand-turn">{player?.isBot ? 'THINKING...' : 'TURN'}</span>}
      {ping && <HudPing ping={ping} className="squad-hand-ping" />}
    </>
  )
  return (
    <div className={`squad-hand ${active ? 'is-active' : ''} ${position === 'bottom' ? 'is-bottom' : ''}`}>
      {onSelect ? (
        <button type="button" className="squad-hand-label is-clickable" onClick={onSelect} aria-label={`Open actions for ${player?.name || `P${seat + 1}`}`}>
          {label}
        </button>
      ) : (
        <div className="squad-hand-label">{label}</div>
      )}
      <div className="flex items-center justify-center gap-0.5">
        {(player?.hand ?? []).map((card) => <Card key={card.id} card={card} small />)}
      </div>
    </div>
  )
}

type PlayerActionPopoverProps = {
  player: PlayerView
  seat: Seat
  points: number
  status: string
  ping: PingDisplay | null
  myProfile: Profile | null
  cloudMode: boolean
  incomingRequest: IncomingRequest | null
  friendBusy: boolean
  friendError: string
  friendVersion: number
  onRespondFriend: (requestId: string, accept: boolean) => void
  onFriendsChanged: () => void
  onClose: () => void
}

function PlayerActionPopover({ player, seat, points, status, ping, myProfile, cloudMode, incomingRequest, friendBusy, friendError, friendVersion, onRespondFriend, onFriendsChanged, onClose }: PlayerActionPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const cloudProfile = myProfile && cloudFriendsEnabled(myProfile) ? myProfile : null
  const targetId = player.profileId
  const cloudAdd = Boolean(cloudMode && cloudProfile && !player.isBot && targetId && !targetId.startsWith('guest-'))
  const myId = cloudProfile?.id ?? ''
  const [friendStatus, setFriendStatus] = useState<FriendshipStatus | 'loading'>(cloudAdd ? 'loading' : 'none')
  const [localAdded, setLocalAdded] = useState(() =>
    readLocalFriends().some((friend) => friend.username.toLowerCase() === player.name.toLowerCase()),
  )
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!cloudAdd || !targetId) {
      setFriendStatus('none')
      return
    }
    let cancelled = false
    setFriendStatus('loading')
    void getFriendshipStatus(myId, targetId)
      .then((next) => { if (!cancelled) setFriendStatus(next) })
      .catch((err) => {
        if (cancelled) return
        setFriendStatus('none')
        setError(err instanceof Error ? err.message : 'Could not check friendship')
      })
    return () => { cancelled = true }
  }, [cloudAdd, myId, targetId, friendVersion])

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const addCloud = async () => {
    if (!cloudProfile || !targetId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await sendFriendRequestById(cloudProfile.id, targetId)
      setFriendStatus(result === 'sent' ? 'outgoing' : 'friends')
      setNotice(result === 'accepted' ? 'Friend request accepted — you are now friends' : 'Friend request sent')
      onFriendsChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add friend')
    } finally {
      setBusy(false)
    }
  }

  const addLocal = () => {
    setError('')
    setNotice('')
    try {
      addLocalFriend(player.name, myProfile?.username)
      setLocalAdded(true)
      setNotice('Added to your local friends list')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add friend')
    }
  }

  const copyName = async () => {
    setError('')
    try {
      await navigator.clipboard.writeText(player.name)
      setCopied(true)
    } catch {
      setError('Could not copy username')
    }
  }

  const cloudLabel = friendStatus === 'loading' ? 'CHECKING...'
    : friendStatus === 'friends' ? 'FRIENDS'
      : friendStatus === 'outgoing' ? 'REQUEST SENT'
        : friendStatus === 'incoming' ? 'ACCEPT REQUEST'
          : friendStatus === 'self' ? 'THIS IS YOU'
            : 'ADD FRIEND'
  const incomingPending = friendStatus === 'incoming'
  const canAddCloud = friendStatus === 'none'

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="player-popover-layer"
    >
      <motion.div
        ref={panelRef}
        initial={{ opacity: 0, scale: 0.92, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 12 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
        className="player-popover"
        role="dialog"
        aria-modal="false"
        aria-label={`Player actions for ${player.name || `P${seat + 1}`}`}
      >
        <header className="player-popover-head">
          <AvatarFrame variant="cyan" className="player-popover-avatar" active={status === 'PLAYING'} glyphId={player.glyphId} avatarUrl={player.avatarUrl} />
          <div className="player-popover-identity">
            <p className="player-popover-kicker">TENNO DOSSIER</p>
            <p className="player-popover-name">{player.name || 'AWAITING TENNO'}</p>
            <p className="player-popover-tags">
              <span className="squad-seat-pill">P{seat + 1}</span>
              <span>{status}</span>
              {player.isBot && <span className="player-popover-bot">BOT</span>}
            </p>
          </div>
          <button type="button" className="drawer-close player-popover-close" onClick={onClose} aria-label="Close player actions">✕</button>
        </header>

        <div className="player-popover-stats">
          <div><span>POINTS</span><strong>{points}</strong></div>
          {ping && <div><span>PING</span><strong><HudPing ping={ping} /></strong></div>}
          {typeof player.chips === 'number' && <div><span>CHIPS</span><strong>◇ {player.chips.toLocaleString()}</strong></div>}
        </div>

        {(error || friendError) && <p className="player-popover-message is-error" role="alert">{error || friendError}</p>}
        {notice && <p className="player-popover-message is-notice" role="status">{notice}</p>}

        <div className="player-popover-actions">
          {cloudAdd && (
            <button
              type="button"
              className="action-button w-full"
              disabled={busy || friendBusy || friendStatus === 'loading' || !(canAddCloud || (incomingPending && Boolean(incomingRequest)))}
              onClick={() => {
                if (incomingPending && incomingRequest) onRespondFriend(incomingRequest.id, true)
                else if (canAddCloud) void addCloud()
              }}
            >
              {friendBusy && (incomingPending || friendStatus === 'loading') ? 'WORKING...' : cloudLabel}
            </button>
          )}
          {cloudAdd && incomingPending && incomingRequest && (
            <button
              type="button"
              className="ghost-button w-full"
              disabled={busy || friendBusy}
              onClick={() => onRespondFriend(incomingRequest.id, false)}
            >
              DECLINE
            </button>
          )}
          {!cloudMode && !player.isBot && player.name && (
            <button type="button" className="action-button w-full" disabled={busy || localAdded} onClick={addLocal}>
              {localAdded ? 'FRIENDS' : 'ADD LOCAL FRIEND'}
            </button>
          )}
          {cloudMode && !cloudAdd && !player.isBot && (
            <p className="player-popover-note">{cloudProfile ? 'This Tenno has no Cloud profile.' : 'Sign in with a Cloud account to add friends.'}</p>
          )}
          <button type="button" className="ghost-button w-full" disabled={!player.name} onClick={() => void copyName()}>
            {copied ? 'COPIED' : 'COPY USERNAME'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  )
}

type RosterListProps = {
  state: RoomView
  profile: Profile | null
  cloudMode: boolean
  friendSnapshot: FriendSnapshot
  friendBusyKey: string | null
  friendError: string
  onRespondFriend: (requestId: string, accept: boolean) => void
  onAddFriend: (targetProfileId: string) => void
}

function RosterList({ state, profile, cloudMode, friendSnapshot, friendBusyKey, friendError, onRespondFriend, onAddFriend }: RosterListProps) {
  const spectators: Spectator[] = state.spectators ?? []
  const cloudProfile = profile && cloudMode && cloudFriendsEnabled(profile) ? profile : null
  const incoming = cloudProfile ? friendSnapshot.incoming : []
  return (
    <div className="roster-list">
      {friendError && <p className="roster-friend-error" role="alert">{friendError}</p>}
      {incoming.length > 0 && (
        <>
          <p className="roster-head">FRIEND REQUESTS ({incoming.length})</p>
          {incoming.map((request) => {
            const busy = friendBusyKey === `req:${request.id}`
            return (
              <div key={request.id} className="roster-row is-request">
                <span className="roster-name">FRIEND REQUEST: {request.username}</span>
                <div className="roster-friend-actions">
                  <button
                    type="button"
                    className="roster-friend-btn is-accept"
                    disabled={busy}
                    onClick={() => onRespondFriend(request.id, true)}
                  >
                    {busy ? '...' : 'ACCEPT'}
                  </button>
                  <button
                    type="button"
                    className="roster-friend-btn is-decline"
                    disabled={busy}
                    onClick={() => onRespondFriend(request.id, false)}
                  >
                    DECLINE
                  </button>
                </div>
              </div>
            )
          })}
        </>
      )}
      <p className="roster-head">PLAYERS ({state.players.length})</p>
      {state.players.map((player, index) => {
        const canFriend = Boolean(
          cloudProfile
          && player.name
          && !player.isBot
          && player.profileId
          && !player.profileId.startsWith('guest-')
          && player.profileId !== cloudProfile.id,
        )
        const incomingRequest = canFriend ? incoming.find((request) => request.profileId === player.profileId) : undefined
        const isFriend = canFriend && friendSnapshot.friends.some((friend) => friend.profileId === player.profileId)
        const isOutgoing = canFriend && Boolean(player.profileId && friendSnapshot.outgoingIds?.includes(player.profileId))
        const busy = Boolean(incomingRequest && friendBusyKey === `req:${incomingRequest.id}`)
        const addBusy = friendBusyKey === `add:${player.profileId}`
        return (
          <div key={index} className={`roster-row ${state.status === 'playing' && state.turn === index ? 'is-active' : ''}`}>
            <AvatarFrame variant={index === 0 ? 'cyan' : 'silver'} className="h-6 w-6" glyphId={player.glyphId} avatarUrl={player.avatarUrl} />
            <span className="roster-name">{player.name || 'WAITING...'}</span>
            <span className="roster-pts">{state.scores[index] ?? 0} PTS</span>
            {incomingRequest && (
              <div className="roster-friend-actions">
                <button
                  type="button"
                  className="roster-friend-btn is-accept"
                  disabled={busy}
                  onClick={() => onRespondFriend(incomingRequest.id, true)}
                >
                  {busy ? '...' : 'ACCEPT'}
                </button>
                <button
                  type="button"
                  className="roster-friend-btn is-decline"
                  disabled={busy}
                  onClick={() => onRespondFriend(incomingRequest.id, false)}
                >
                  DECLINE
                </button>
              </div>
            )}
            {isFriend && <span className="roster-friend-tag is-friends">FRIENDS</span>}
            {isOutgoing && <span className="roster-friend-tag">REQUEST SENT</span>}
            {canFriend && !incomingRequest && !isFriend && !isOutgoing && (
              <button
                type="button"
                className="roster-friend-btn"
                disabled={addBusy}
                onClick={() => onAddFriend(player.profileId!)}
              >
                {addBusy ? '...' : 'ADD FRIEND'}
              </button>
            )}
          </div>
        )
      })}
      <p className="roster-head">SPECTATORS ({spectators.length})</p>
      {spectators.length === 0 && <p className="roster-empty">NO SPECTATORS</p>}
      {spectators.map((item) => (
        <div key={item.id} className="roster-row is-spectator">
          <AvatarFrame variant="silver" className="h-6 w-6" glyphId={item.glyphId} avatarUrl={item.avatarUrl} />
          <span className="roster-name">{item.name}</span>
          <span className="roster-tag">SPECTATOR</span>
        </div>
      ))}
    </div>
  )
}

export function GameTable({ state, seat, onAction, onUiBlockedChange, onLeave, playerId, role, chatTransport, initialChat, profile, onProfileChange, onLogout, isOnline, isCustom = false, isCloudRoom = false, connectionMode, transportLabel, disconnected, timeoutAuthority = false, friendPresence = {} }: Props) {
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null)
  const [discardOver, setDiscardOver] = useState(false)
  const [showStore, setShowStore] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showFriends, setShowFriends] = useState(false)
  const [pingMs, setPingMs] = useState<number | null>(null)
  const [roomPings, setRoomPings] = useState<Record<number, number>>({})
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false)
  const exitWrapRef = useRef<HTMLDivElement>(null)
  const [adState, setAdState] = useState<AdState>({ claims: 0, cooldownUntil: 0 })
  const [chipGain, setChipGain] = useState<ChipGain | null>(null)
  const [chipPulse, setChipPulse] = useState(false)
  const [visibleScore, setVisibleScore] = useState<ScoreEvent | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [invalidSlot, setInvalidSlot] = useState<number | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [discardBurst, setDiscardBurst] = useState<number | null>(null)
  const [dragOnly, setDragOnly] = useState(() => localStorage.getItem('portau.dragOnly') === 'true')
  const [turnTimer, setTurnTimer] = useState(() => localStorage.getItem('portau.turnTimer') !== 'false')
  const [soundOn, setSoundOn] = useState(() => isSfxEnabled())
  const [chatToasts, setChatToasts] = useState(() => localStorage.getItem('portau.chatToasts') !== 'false')
  const [experimentalP2p, setExperimentalP2p] = useState(() => isExperimentalP2pActive())
  const [friendSnapshot, setFriendSnapshot] = useState<FriendSnapshot>(EMPTY_FRIENDS)
  const [friendBusyKey, setFriendBusyKey] = useState<string | null>(null)
  const [friendError, setFriendError] = useState('')
  const [friendVersion, setFriendVersion] = useState(0)
  const [discardInvalid, setDiscardInvalid] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatToast, setChatToast] = useState<ChatMessage | null>(null)
  const chatToastTimer = useRef<number | undefined>(undefined)
  const [rosterOpen, setRosterOpen] = useState(false)
  const [selectedSeat, setSelectedSeat] = useState<Seat | null>(null)
  const [seenChat, setSeenChat] = useState(() => initialChat?.length ?? 0)
  const [now, setNow] = useState(() => Date.now())

  const isSpectator = role === 'spectator' || Boolean(state.spectatorMode)
  const chatName = profile?.username || (isSpectator ? 'SPECTATOR' : 'TENNO')
  const { messages: chatMessages, send: sendChat } = useRoomChat(state.code, chatTransport, initialChat)
  const unreadChat = chatOpen ? 0 : Math.max(0, chatMessages.length - seenChat)

  useEffect(() => { localStorage.removeItem('portau.quickDraw') }, [])
  useEffect(() => { if (chatOpen) setSeenChat(chatMessages.length) }, [chatOpen, chatMessages.length])

  // Cloud friendship snapshot + Realtime updates for banners, roster, and player popovers.
  const seenFriendRequestsRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    seenFriendRequestsRef.current = null
    if (!profile || !cloudFriendsEnabled(profile)) {
      setFriendSnapshot(EMPTY_FRIENDS)
      return
    }
    let cancelled = false
    let firstLoad = true
    const load = () => {
      void fetchFriends(profile)
        .then((snapshot) => {
          if (cancelled) return
          if (firstLoad) {
            firstLoad = false
            seenFriendRequestsRef.current = new Set(snapshot.incoming.map((request) => request.id))
          } else {
            const seen = seenFriendRequestsRef.current ?? new Set<string>()
            let added = false
            for (const request of snapshot.incoming) {
              if (seen.has(request.id)) continue
              seen.add(request.id)
              added = true
            }
            seenFriendRequestsRef.current = seen
            if (added) sfx.friendNotify()
          }
          setFriendSnapshot(snapshot)
          setFriendVersion((version) => version + 1)
        })
        .catch(() => {})
    }
    load()
    const stop = subscribeFriendshipChanges(profile, load)
    const poll = window.setInterval(load, 15000)
    return () => {
      cancelled = true
      stop()
      window.clearInterval(poll)
    }
  }, [profile?.id, profile?.username, profile?.isGuest])

  // Sound effect triggers derived from previous authoritative state.
  const prevGameRef = useRef<{
    status: RoomView['status']
    turn: Seat
    revision: number
    board: RoomView['board']
    scores: number[]
    draws: number[]
    hands: string[][]
  } | null>(null)
  useEffect(() => {
    const current = {
      status: state.status,
      turn: state.turn,
      revision: state.revision,
      board: [...state.board],
      scores: [...state.scores],
      draws: [...(state.draws ?? [])],
      hands: state.players.map((player) => player.hand.map((card) => card.id)),
    }
    const prev = prevGameRef.current
    prevGameRef.current = current
    if (!prev) {
      if (state.status === 'playing') sfx.turnChange(!isSpectator && state.turn === seat)
      return
    }
    if (current.revision === prev.revision) return
    if (state.status === 'finished' && prev.status !== 'finished' && !isSpectator) {
      if (state.winner === seat) sfx.win()
      else if (state.winner !== null) sfx.lose()
    }
    const enteredPlaying = state.status === 'playing' && prev.status !== 'playing'
    const turnChanged = state.status === 'playing' && prev.status === 'playing' && current.turn !== prev.turn
    if (enteredPlaying || turnChanged) sfx.turnChange(!isSpectator && current.turn === seat)
    let boardChanged = false
    let jokerStolen = false
    for (let index = 0; index < current.board.length; index++) {
      const before = prev.board[index]
      const after = current.board[index]
      if ((before?.id ?? null) === (after?.id ?? null)) continue
      boardChanged = true
      if (before && after !== before && isJoker(before) && !(after && isJoker(after))) jokerStolen = true
    }
    if (boardChanged && !enteredPlaying) {
      if (jokerStolen) sfx.stealJoker()
      else sfx.cardPlay()
    } else if (!boardChanged && state.status === 'playing' && prev.status === 'playing') {
      const scoreSpent = current.scores.some((score, index) => score < (prev.scores[index] ?? 0))
      const drawsSpent = current.draws.some((draw, index) => draw < (prev.draws[index] ?? 0))
      const handSwapped = current.hands.some((hand, index) => {
        const previous = prev.hands[index] ?? []
        return hand.length !== previous.length || hand.some((id, cardIndex) => id !== previous[cardIndex])
      })
      if (scoreSpent || drawsSpent || handSwapped) sfx.tradeCard()
    }
  }, [state, seat, isSpectator])

  // Chat chime + toast only for new messages from someone else (own sends stay silent).
  const seenChatIdsRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (seenChatIdsRef.current === null) {
      seenChatIdsRef.current = new Set(chatMessages.map((message) => message.id))
      return
    }
    const seen = seenChatIdsRef.current
    let incoming: ChatMessage | null = null
    for (const message of chatMessages) {
      if (seen.has(message.id)) continue
      seen.add(message.id)
      if (message.senderId !== playerId) incoming = message
    }
    if (incoming) {
      sfx.chatMessage()
      if (chatToasts) {
        setChatToast(incoming)
        if (chatToastTimer.current !== undefined) window.clearTimeout(chatToastTimer.current)
        chatToastTimer.current = window.setTimeout(() => setChatToast(null), 4000)
      }
    }
  }, [chatMessages, playerId, chatToasts])

  useEffect(() => {
    if (chatToasts) return
    if (chatToastTimer.current !== undefined) window.clearTimeout(chatToastTimer.current)
    setChatToast(null)
  }, [chatToasts])

  useEffect(() => () => {
    if (chatToastTimer.current !== undefined) window.clearTimeout(chatToastTimer.current)
  }, [])

  const refreshFriendsNow = async () => {
    if (!profile || !cloudFriendsEnabled(profile)) return
    try {
      const snapshot = await fetchFriends(profile)
      setFriendSnapshot(snapshot)
      setFriendVersion((version) => version + 1)
    } catch {
      // Keep the last known snapshot; Realtime or the next poll will refresh it.
    }
  }

  const handleFriendResponse = async (requestId: string, accept: boolean) => {
    if (!profile || !cloudFriendsEnabled(profile)) return
    setFriendError('')
    setFriendBusyKey(`req:${requestId}`)
    try {
      await respondFriendRequest(profile, requestId, accept)
      if (accept) sfx.friendNotify()
      await refreshFriendsNow()
    } catch (err) {
      setFriendError(err instanceof Error ? err.message : 'Could not update friend request')
    } finally {
      setFriendBusyKey(null)
    }
  }

  const handleAddFriendById = async (targetProfileId: string) => {
    if (!profile || !cloudFriendsEnabled(profile)) return
    setFriendError('')
    setFriendBusyKey(`add:${targetProfileId}`)
    try {
      await sendFriendRequestById(profile.id, targetProfileId)
      await refreshFriendsNow()
    } catch (err) {
      setFriendError(err instanceof Error ? err.message : 'Could not send friend request')
    } finally {
      setFriendBusyKey(null)
    }
  }

  const invalidTimer = useRef<number | undefined>(undefined)
  const flashTimer = useRef<number | undefined>(undefined)
  const burstTimer = useRef<number | undefined>(undefined)
  const chipTimer = useRef<number | undefined>(undefined)
  const scoreTimer = useRef<number | undefined>(undefined)
  const pointerStart = useRef<PointerStart | null>(null)
  const suppressClick = useRef(false)

  const uiBlocked = showStore || showSettings || showProfile || showFriends
  const turnLimit = state.turnLimitSec ?? 0
  const turnStarted = state.turnStartedAt ?? 0
  const timeoutKeyRef = useRef('')
  const timeoutWarnRef = useRef('')
  const graceStartRef = useRef(0)
  const [effectiveStart, setEffectiveStart] = useState(turnStarted)

  useEffect(() => {
    onUiBlockedChange?.(uiBlocked)
    return () => onUiBlockedChange?.(false)
  }, [uiBlocked, onUiBlockedChange])

  // Sanitize the authoritative turn start locally so skewed clocks cannot stall or rush the timer.
  useEffect(() => {
    const nowMs = Date.now()
    let start = turnStarted
    if (!turnStarted || turnStarted > nowMs + 2000) {
      start = nowMs
    } else if (turnLimit > 0 && nowMs - turnStarted > turnLimit * 1000 + 3000) {
      // Stale turn from a late join/spectate: show 0, but keep the board playable during grace.
      start = nowMs - turnLimit * 1000
    }
    graceStartRef.current = nowMs
    timeoutKeyRef.current = ''
    setEffectiveStart(start)
    setNow(nowMs)
  }, [state.turn, turnStarted, turnLimit])

  useEffect(() => {
    if (turnLimit <= 0) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [turnLimit, state.turn, turnStarted, state.status])

  const secondsLeft = turnLimit > 0 && state.status === 'playing'
    ? Math.min(turnLimit, Math.max(0, Math.ceil((effectiveStart + turnLimit * 1000 - now) / 1000)))
    : null
  const urgentTimer = secondsLeft !== null && secondsLeft <= 10

  useEffect(() => {
    if (state.status !== 'playing' || turnLimit <= 0 || secondsLeft === null || secondsLeft > 10 || secondsLeft <= 0) return
    const key = `${state.turn}:${turnStarted}:${effectiveStart}`
    if (timeoutWarnRef.current === key) return
    timeoutWarnRef.current = key
    sfx.timeoutWarning()
  }, [state.status, turnLimit, secondsLeft, state.turn, turnStarted, effectiveStart])

  useEffect(() => {
    if (!timeoutAuthority || isSpectator || state.status !== 'playing' || turnLimit <= 0 || secondsLeft === null || secondsLeft > 0) return
    const key = `${state.turn}:${turnStarted}:${effectiveStart}`
    if (timeoutKeyRef.current === key) return
    const zeroAt = Math.max(effectiveStart + turnLimit * 1000, graceStartRef.current)
    const delay = Math.max(0, zeroAt + 1500 - Date.now())
    const timer = window.setTimeout(() => {
      if (timeoutKeyRef.current === key) return
      timeoutKeyRef.current = key
      onAction({ type: 'timeout', seat: state.turn })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [timeoutAuthority, isSpectator, state.status, turnLimit, secondsLeft, state.turn, turnStarted, effectiveStart, onAction])

  // Latency probes: skipped in local bot games, P2P ping/pong relay, or Cloud room reports.
  const pingMode: 'local' | 'p2p' | 'cloud' = !isOnline ? 'local' : chatTransport ? 'p2p' : 'cloud'
  useEffect(() => {
    setRoomPings({})
    if (pingMode !== 'p2p' || !chatTransport?.onPings) return
    return chatTransport.onPings((pings) => setRoomPings({ ...pings }))
  }, [pingMode, chatTransport, state.code])

  useEffect(() => {
    setPingMs(null)
    if (pingMode === 'local') return
    if (pingMode === 'p2p') {
      if (!chatTransport?.onPing) return
      return chatTransport.onPing((ms) => setPingMs(ms))
    }
    let cancelled = false
    const stop = subscribeRoomPings(state.code, (report) => {
      if (cancelled) return
      setRoomPings((prev) => (prev[report.seat] === report.ms ? prev : { ...prev, [report.seat]: report.ms }))
    })
    if (isSpectator) {
      return () => { cancelled = true; stop() }
    }
    const probe = () => {
      void measureRoomPing(state.code)
        .then((ms) => {
          if (cancelled || ms === null) return
          setPingMs(ms)
          sendRoomPingReport(state.code, { seat, profileId: profile?.id ?? playerId, ms })
        })
        .catch(() => { if (!cancelled) setPingMs(null) })
    }
    probe()
    const timer = window.setInterval(probe, 4000)
    return () => { cancelled = true; stop(); window.clearInterval(timer) }
  }, [pingMode, chatTransport, state.code, isSpectator, seat, playerId, profile?.id])

  const cloudMode = isCloudAuthEnabled
  const ownReported = pingMode === 'p2p' ? roomPings[seat] : undefined
  const selfPing: PingDisplay | null = pingMode === 'local' || state.players[seat]?.isBot
    ? null
    : disconnected
      ? { text: '--ms', tone: 'bad', label: 'disconnected' }
      : typeof ownReported === 'number'
        ? latencyPing(ownReported)
        : pingMs === null
          ? { text: '--ms', tone: 'idle', label: 'no response yet' }
          : latencyPing(pingMs)
  const pingForSeat = (targetSeat: Seat): PingDisplay | null => {
    if (pingMode === 'local') return null
    if (state.players[targetSeat]?.isBot) return null
    if (!isSpectator && targetSeat === seat) return selfPing
    const reported = roomPings[targetSeat] ?? state.playerPings?.[targetSeat]
    if (typeof reported === 'number' && Number.isFinite(reported)) return latencyPing(reported)
    return { text: '--ms', tone: disconnected ? 'bad' : 'idle', label: disconnected ? 'disconnected' : 'not reported yet' }
  }

  const exitNeedsConfirm = Boolean(!isSpectator && isOnline && state.status === 'playing')
  useEffect(() => {
    if (!exitConfirmOpen) return
    const onDown = (event: PointerEvent) => {
      if (!exitWrapRef.current?.contains(event.target as Node)) setExitConfirmOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setExitConfirmOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [exitConfirmOpen])
  useEffect(() => {
    if (!exitNeedsConfirm || disconnected) setExitConfirmOpen(false)
  }, [exitNeedsConfirm, disconnected])

  useEffect(() => {
    if (state.status === 'finished') setSelectedSeat(null)
  }, [state.status])

  useEffect(() => () => {
    window.clearTimeout(invalidTimer.current)
    window.clearTimeout(flashTimer.current)
    window.clearTimeout(burstTimer.current)
    window.clearTimeout(chipTimer.current)
    window.clearTimeout(scoreTimer.current)
  }, [])

  useEffect(() => {
    if (!state.scoreEvent) {
      setVisibleScore(null)
      return
    }
    setVisibleScore(state.scoreEvent)
    window.clearTimeout(scoreTimer.current)
    scoreTimer.current = window.setTimeout(() => setVisibleScore(null), 1100)
  }, [state.scoreEvent?.token])

  const opponent = (1 - seat) as Seat
  const count = state.players.length
  const myTurn = !isSpectator && state.status === 'playing' && state.turn === seat
  const opponentActive = state.status === 'playing' && state.turn === opponent
  const canAct = myTurn && !uiBlocked
  const chips = state.players[seat]?.chips ?? STARTING_CHIPS
  const stake = Math.max(0, Math.floor(state.bet ?? 0))
  const canRematch = chips >= stake
  const myName = state.players[seat]?.name || profile?.username || 'TENNO'
  const squadBadge = count > 2 ? (count === 4 ? '4P SQUAD FFA' : '3P TRIAD') : null
  const turnPlayer = state.players[state.turn]
  const turnLabel = state.status === 'finished'
    ? 'MATCH COMPLETE'
    : state.status === 'waiting'
      ? (count === 2 ? 'WAITING FOR RIVAL' : 'WAITING FOR PLAYERS')
      : myTurn
        ? 'YOUR TURN'
        : count === 2 && !isSpectator
          ? 'RIVAL TURN'
          : `P${state.turn + 1} · ${turnPlayer?.name || `P${state.turn + 1}`}'S TURN`
  const pot = stake * count
  const hand = isSpectator ? [] : visibleCards(state.players[seat]?.hand ?? [])
  const opponentHand = state.players[opponent]?.hand ?? []
  const handSeats = state.players.map((_, index) => index as Seat).filter((index) => isSpectator || index !== seat)
  const spectatorTopCount = count === 2 ? 1 : 2
  const topHandSeats = handSeats.slice(0, spectatorTopCount)
  const bottomHandSeats = handSeats.slice(spectatorTopCount)
  const spectatorCount = state.spectators?.length ?? 0
  const playerNames = state.players.map((player) => player.name || 'AWAITING TENNO')
  const playable = playableCards(hand, state.board)
  const fresh = state.drawnThisTurn?.[seat] ?? []
  const tradesLeft = state.draws?.[seat] ?? TRADES_PER_TURN
  const canTrade = myTurn && state.scores[seat] >= 1 && tradesLeft > 0
  const isUntradable = (cardId: string) => !canTrade || fresh.includes(cardId)
  const canTradeCard = (cardId: string) => canTrade && !fresh.includes(cardId)
  const dragCard = drag ? hand.find((card) => card.id === drag.cardId) : null
  const discardHighlighted = discardOver && canTrade
  const activeSelectedSeat = selectedSeat !== null && state.players[selectedSeat] ? selectedSeat : null
  const selectedPlayer = activeSelectedSeat !== null ? state.players[activeSelectedSeat] : null
  const selectedStatus = activeSelectedSeat === null
    ? ''
    : state.status === 'finished'
      ? 'FINISHED'
      : state.status === 'playing' && state.turn === activeSelectedSeat ? 'PLAYING' : 'WAITING'
  const cloudProfile = profile && cloudMode && cloudFriendsEnabled(profile) ? profile : null
  const incomingRequests = cloudProfile ? friendSnapshot.incoming : []
  const currentFriendRequest = incomingRequests[0] ?? null
  const selectedIncomingRequest = selectedPlayer && cloudProfile
    ? friendSnapshot.incoming.find((request) => request.profileId === selectedPlayer.profileId) ?? null
    : null

  const openSlots = RANKS.map((_, index) => index).filter((slot) => !state.board[slot])
  const bestOpenSlot = openSlots.reduce<number | null>((best, slot) => {
    if (best === null) return slot
    return scoreForSlot(state.board, slot) > scoreForSlot(state.board, best) ? slot : best
  }, null)

  const showFlash = (text: string) => {
    setFlash({ text, token: Date.now() + Math.random() })
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), 1200)
  }

  const rejectSlot = (slot: number, text: string) => {
    setInvalidSlot(slot)
    window.clearTimeout(invalidTimer.current)
    invalidTimer.current = window.setTimeout(() => setInvalidSlot(null), 500)
    showFlash(text)
  }

  const play = (cardId: string, slot: number) => {
    if (!canAct) return
    const card = hand.find((item) => item.id === cardId)
    if (!card) return
    const occupant = state.board[slot]
    if (occupant && !isJoker(occupant)) return rejectSlot(slot, 'SLOT OCCUPIED — TURN NOT SPENT')
    if (occupant && (isJoker(card) || rankIndex(card.rank) !== slot)) return rejectSlot(slot, 'NOT THE MATCHING RANK')
    if (!occupant && !isJoker(card) && rankIndex(card.rank) !== slot) return rejectSlot(slot, 'RANK MISMATCH — TURN NOT SPENT')
    onAction({ type: 'play', seat, cardId, slot })
  }

  const trade = (cardId: string) => {
    if (!canAct) return
    if (state.scores[seat] < 1) return showFlash('Need 1 point')
    if (tradesLeft <= 0) return showFlash('No trades left')
    if (fresh.includes(cardId)) return showFlash('Fresh card cannot be traded this turn')
    onAction({ type: 'trade', seat, cardId })
    setDiscardBurst(Date.now() + Math.random())
    window.clearTimeout(burstTimer.current)
    burstTimer.current = window.setTimeout(() => setDiscardBurst(null), 650)
  }

  const tradeAll = () => {
    if (!canAct || playable.length > 0) return
    onAction({ type: 'tradeAll', seat })
    setDiscardBurst(Date.now() + Math.random())
    window.clearTimeout(burstTimer.current)
    burstTimer.current = window.setTimeout(() => setDiscardBurst(null), 650)
  }

  const grantChips = (amount: number) => {
    onAction({ type: 'addChips', seat, amount })
    const token = Date.now() + Math.random()
    setChipGain({ amount, token })
    setChipPulse(true)
    window.clearTimeout(chipTimer.current)
    chipTimer.current = window.setTimeout(() => {
      setChipGain(null)
      setChipPulse(false)
    }, 1400)
  }

  const rematchVoted = Boolean(state.rematchVotes?.[playerId])
  const requestRematch = () => {
    if (!canRematch) return showFlash("Not enough chips for this room's stake")
    onAction(isOnline ? { type: 'rematchVote', seat, playerId } : { type: 'rematch' })
  }

  const claimAd = () => {
    setAdState((prev) => ({
      claims: Math.min(prev.claims + 1, 3),
      cooldownUntil: Date.now() + 30_000,
    }))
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

  const setExperimentalP2pPref = (value: boolean) => {
    if (!isCloudAuthEnabled) return
    setExperimentalP2pEnabled(value)
    setExperimentalP2p(value)
  }

  const startPointerDrag = (event: ReactPointerEvent<HTMLDivElement>, cardId: string) => {
    if (!canAct || event.button !== 0) return
    pointerStart.current = { cardId, startX: event.clientX, startY: event.clientY, moved: false }
  }

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const start = pointerStart.current
      if (!start) return
      if (!start.moved && Math.hypot(event.clientX - start.startX, event.clientY - start.startY) < 6) return
      start.moved = true
      suppressClick.current = true
      setDrag({ cardId: start.cardId, x: event.clientX, y: event.clientY })
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slot = target?.closest('[data-slot]')
      setDragOverSlot(slot ? Number(slot.getAttribute('data-slot')) : null)
      const overDiscard = Boolean(target?.closest('[data-discard-zone]'))
      setDiscardOver(overDiscard && canTrade)
      setDiscardInvalid(overDiscard && !canTradeCard(start.cardId))
    }

    const up = (event: PointerEvent) => {
      const start = pointerStart.current
      if (!start) return
      pointerStart.current = null
      setDrag(null)
      setDragOverSlot(null)
      setDiscardOver(false)
      setDiscardInvalid(false)
      if (!start.moved) {
        window.setTimeout(() => { suppressClick.current = false }, 0)
        return
      }
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const slot = target?.closest('[data-slot]')
      if (slot) play(start.cardId, Number(slot.getAttribute('data-slot')))
      else if (target?.closest('[data-discard-zone]')) trade(start.cardId)
      window.setTimeout(() => { suppressClick.current = false }, 0)
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [canAct, canTradeCard, hand, play, trade])

  return (
    <main className="table-root">
      <TableEnvironment />

      <div className="hud-toast-stack">
        {currentFriendRequest && (
          <div className="friend-request-stack" role="status" aria-live="polite">
            <div className="friend-request-banner">
              <div className="friend-request-copy">
                <p className="friend-request-title">FRIEND REQUEST: <strong>{currentFriendRequest.username}</strong></p>
                {incomingRequests.length > 1 && (
                  <span className="friend-request-more">+{incomingRequests.length - 1} MORE</span>
                )}
              </div>
              <div className="friend-request-actions">
                <button
                  type="button"
                  className="friend-request-btn is-accept"
                  disabled={friendBusyKey === `req:${currentFriendRequest.id}`}
                  onClick={() => void handleFriendResponse(currentFriendRequest.id, true)}
                >
                  {friendBusyKey === `req:${currentFriendRequest.id}` ? '...' : 'ACCEPT'}
                </button>
                <button
                  type="button"
                  className="friend-request-btn is-decline"
                  disabled={friendBusyKey === `req:${currentFriendRequest.id}`}
                  onClick={() => void handleFriendResponse(currentFriendRequest.id, false)}
                >
                  DECLINE
                </button>
              </div>
            </div>
            {friendError && <p className="friend-request-error" role="alert">{friendError}</p>}
          </div>
        )}
        <AnimatePresence initial={false}>
          {chatToast && chatToasts && (
            <motion.div
              key={chatToast.id}
              initial={{ opacity: 0, x: 18, y: -4 }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.18 }}
              className="chat-toast"
              role="status"
              aria-live="polite"
            >
              {chatToast.glyphId && (
                <AvatarFrame variant={chatToast.role === 'spectator' ? 'silver' : 'cyan'} className="chat-toast-avatar" glyphId={chatToast.glyphId} />
              )}
              <div className="chat-toast-copy">
                <p className="chat-toast-meta">
                  <span className="chat-toast-name">{chatToast.name}</span>
                  <span className="chat-toast-tag">{chatToast.role === 'spectator' ? 'SPECTATOR' : `P${(chatToast.seat ?? 0) + 1}`}</span>
                </p>
                <p className="chat-toast-text">{chatToast.text}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!isSpectator && (
        <PlayerHud
          points={state.scores[seat] ?? 0}
          status={state.status === 'finished' ? 'FINISHED' : myTurn ? 'PLAYING' : 'WAITING'}
          active={myTurn}
          variant="cyan"
          name={myName}
          position="bottom"
          seat={seat}
          isSelf
          glyphId={state.players[seat]?.glyphId ?? profile?.glyphId}
          avatarUrl={state.players[seat]?.avatarUrl ?? profile?.avatarUrl}
          ping={selfPing}
        />
      )}
      {count === 2 && !isSpectator && (
        <PlayerHud
          points={state.scores[opponent] ?? 0}
          status={state.status === 'finished' ? 'FINISHED' : opponentActive ? 'PLAYING' : 'WAITING'}
          active={opponentActive}
          variant="silver"
          name={state.players[opponent]?.name || 'AWAITING RIVAL'}
          position="top"
          seat={opponent}
          glyphId={state.players[opponent]?.glyphId}
          avatarUrl={state.players[opponent]?.avatarUrl}
          ping={pingForSeat(opponent)}
          onClick={() => setSelectedSeat(opponent)}
        />
      )}

      <div className={`table-grid-compact ${isSpectator ? 'table-grid-spectator' : ''} relative z-10 mx-auto grid h-full w-full max-w-[177.78vh] grid-rows-[13%_17%_31%_25%_14%] px-[2.5%]`}>
        {/* Top HUD */}
        <div className="table-top-hud grid grid-cols-3 items-start pt-3">
          <div className="table-top-left min-w-0">
            <div className={`table-top-left-inner ${isSpectator ? 'is-spectator' : ''}`}>
              {connectionMode && (
                <span className={`connection-badge is-${connectionMode}`}>
                  {connectionMode === 'p2p' ? 'P2P DIRECT' : connectionMode === 'cloud-fallback' ? 'CLOUD FALLBACK' : 'CLOUD ONLINE'}
                </span>
              )}
              {experimentalP2p && !isCloudRoom && <span className="experimental-p2p-badge">EXPERIMENTAL P2P · 0 STAKE</span>}
              {squadBadge && <span className="squad-badge">{squadBadge}</span>}
              {isSpectator && (
                <span className="spectator-badge" title={playerNames.join(' vs ')}>SPECTATING · ROOM {state.code}</span>
              )}
            </div>
          </div>
          <div className="flex min-w-0 flex-col items-center gap-1 px-1 text-center">
            <p className="font-rajdhani text-[11px] tracking-[0.4em] text-cyan-200/70">ROOM {state.code}</p>
            <p className="font-rajdhani text-[10px] tracking-[0.25em] text-amber-200/70">STAKE: ◇ {stake.toLocaleString()}</p>
            {stake > 0 && <p className="font-rajdhani text-[10px] tracking-[0.25em] text-cyan-200/70">POT: ◇ {pot.toLocaleString()}</p>}
            <p className={`turn-status ${myTurn ? 'is-mine' : state.status === 'playing' ? 'is-turn' : ''}`}>{turnLabel}</p>
            {secondsLeft !== null && (
              <p className={`turn-timer ${urgentTimer ? 'is-urgent' : ''}`} aria-label={`Turn timer ${secondsLeft} seconds`}>
                ⏱ {secondsLeft}s
              </p>
            )}
          </div>

          <div className="table-top-controls flex min-w-0 items-center justify-end gap-2">
            {!isSpectator && (
              <div className="relative flex items-center">
                <button
                  className={`currency-pill currency-trigger ${chipPulse ? 'is-chip-gain' : ''}`}
                  onClick={() => setShowStore(true)}
                  aria-label="Open chip store"
                  title="Open chip store"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5 text-cyan-300 drop-shadow-[0_0_6px_#00d8ff]" fill="currentColor" aria-hidden="true">
                    <path d="M12 1 22 12 12 23 2 12Z" opacity="0.85" />
                    <path d="M12 5 18 12 12 19 6 12Z" fill="#0b2027" />
                  </svg>
                  <RollingChips value={chips} />
                  <span className="chip-add-icon" aria-hidden="true">+</span>
                </button>
                <AnimatePresence>
                  {chipGain && (
                    <motion.span
                      key={chipGain.token}
                      initial={{ opacity: 0, y: 10, scale: 0.8 }}
                      animate={{ opacity: 1, y: -22, scale: 1.1 }}
                      exit={{ opacity: 0, y: -40 }}
                      className="chip-gain-float"
                    >
                      +{chipGain.amount.toLocaleString()}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
            )}
            <button
              className={`hud-toggle hud-icon ${unreadChat > 0 ? 'is-unread' : ''}`}
              onClick={() => { setRosterOpen(false); setChatOpen((open) => !open) }}
              aria-label={unreadChat > 0 ? `Toggle chat, ${unreadChat} unread` : 'Toggle chat'}
              title={unreadChat > 0 ? `Chat (${unreadChat} unread)` : 'Chat'}
              data-unread={unreadChat}
            >
              <ChatBubbleIcon />
              {unreadChat > 0 && <span className="hud-unread-dot" aria-hidden="true" />}
            </button>
            <button
              className={`hud-toggle hud-icon hud-eye ${rosterOpen ? 'is-active' : ''}`}
              onClick={() => { setChatOpen(false); setRosterOpen((open) => !open) }}
              aria-label={`Toggle roster and spectators (${spectatorCount})`}
              title={`Spectators: ${spectatorCount} — open list`}
            >
              <EyeIcon />
              <span className="hud-count">{spectatorCount}</span>
            </button>
            {!isSpectator && (
              <button className="settings-button" onClick={() => setShowSettings(true)} aria-label="Open settings" title="Settings">⚙</button>
            )}
            <FullscreenButton />
            {isSpectator && (
              <button className="hud-toggle hud-icon-text is-leave" onClick={onLeave} title="Leave spectate" aria-label="Leave spectate">
                LEAVE SPECTATE
              </button>
            )}
            {!isSpectator && (
              <div className="match-exit-wrap" ref={exitWrapRef}>
                <button
                  type="button"
                  className={`hud-toggle hud-icon match-exit-icon ${exitConfirmOpen ? 'is-active' : ''}`}
                  onClick={() => {
                    if (exitNeedsConfirm) setExitConfirmOpen((open) => !open)
                    else onLeave()
                  }}
                  aria-label="Exit Match"
                  title="EXIT MATCH"
                  aria-expanded={exitNeedsConfirm ? exitConfirmOpen : undefined}
                >
                  <ExitIcon />
                </button>
                <AnimatePresence>
                  {exitConfirmOpen && exitNeedsConfirm && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.96 }}
                      transition={{ duration: 0.14 }}
                      className="exit-confirm-popover"
                      role="dialog"
                      aria-label="Leave match confirmation"
                    >
                      <p className="exit-confirm-title">LEAVE MATCH?</p>
                      <div className="exit-confirm-actions">
                        <button
                          type="button"
                          className="exit-confirm-btn is-exit"
                          onClick={() => { setExitConfirmOpen(false); onLeave() }}
                        >
                          EXIT
                        </button>
                        <button
                          type="button"
                          className="exit-confirm-btn is-stay"
                          onClick={() => setExitConfirmOpen(false)}
                          autoFocus
                        >
                          STAY
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>

        {/* Opponent hand, above the top rail. */}
        {isSpectator ? (
          <div className="spectator-hands spectator-hands--top">
            <div className="squad-hands">
              {topHandSeats.map((handSeat) => (
                <SquadHand
                  key={handSeat}
                  state={state}
                  seat={handSeat}
                  position="top"
                  active={state.status === 'playing' && state.turn === handSeat}
                  ping={pingForSeat(handSeat)}
                  onSelect={state.players[handSeat]?.name ? () => setSelectedSeat(handSeat) : undefined}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="opponent-hand flex items-center justify-center gap-1">
            {count === 2 ? (
              opponentHand.map((card, index) => (
                <motion.div
                  key={card.id}
                  initial={{ y: -50, opacity: 0, rotate: 0 }}
                  animate={{ y: 0, opacity: 1, rotate: (index - (opponentHand.length - 1) / 2) * 2.5 }}
                  transition={{ delay: index * 0.06, type: 'spring', stiffness: 220, damping: 20 }}
                  className="scale-90"
                >
                  <Card card={card} small />
                </motion.div>
              ))
            ) : (
              <div className="squad-hands">
                {handSeats.map((handSeat) => (
                  <SquadHand
                    key={handSeat}
                    state={state}
                    seat={handSeat}
                    active={state.status === 'playing' && state.turn === handSeat}
                    ping={pingForSeat(handSeat)}
                    onSelect={state.players[handSeat]?.name ? () => setSelectedSeat(handSeat) : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Center track */}
        <div className="relative flex items-center justify-center gap-[2px] px-1">
          {RANKS.map((label, index) => {
            const occupant = state.board[index]
            return (
              <DiamondSlot
                key={index}
                index={index}
                label={label}
                card={occupant}
                isTarget={dragOverSlot === index}
                invalid={invalidSlot === index}
                hint={occupant ? null : scoreForSlot(state.board, index)}
                stealable={Boolean(occupant && isJoker(occupant) && hand.some((card) => !isJoker(card) && rankIndex(card.rank) === index))}
              />
            )
          })}
          <AnimatePresence>
            {visibleScore && (
              <div
                className="pointer-events-none absolute top-2 z-20"
                style={{ left: `${((visibleScore.slot + 0.5) / 13) * 100}%` }}
              >
                <motion.span
                  key={visibleScore.token}
                  initial={{ opacity: 0, y: 10, scale: 0.6 }}
                  animate={{ opacity: 1, y: -34, scale: 1.15 }}
                  exit={{ opacity: 0, y: -58 }}
                  className="-translate-x-1/2 font-chakra text-2xl font-bold text-cyan-200 drop-shadow-[0_0_10px_#00d8ff]"
                >
                  +{visibleScore.points}
                </motion.span>
              </div>
            )}
          </AnimatePresence>
        </div>

        {/* Player hand */}
        {!isSpectator ? (
          <div className="flex items-end justify-center pb-1">
            <AnimatePresence mode="popLayout">
              {hand.map((card, index) => {
                const targetSlot = isJoker(card) ? bestOpenSlot : rankIndex(card.rank)
                return (
                  <motion.div
                    key={card.id}
                    layout
                    initial={{ opacity: 0, x: 0, y: 140, scale: 0.4, rotate: 0 }}
                    animate={{ opacity: 1, x: 0, y: isUntradable(card.id) ? 4 : 0, scale: 1, rotate: fanAngle(index, hand.length) }}
                    exit={{ opacity: 0, y: -60, scale: 0.6 }}
                    transition={{ delay: index * 0.06, type: 'spring', stiffness: 260, damping: 22 }}
                    style={{ zIndex: index }}
                    className={`hand-card ${index ? '-ml-1' : ''} ${canAct ? 'cursor-grab active:cursor-grabbing' : ''}`}
                  >
                    <Card
                      card={card}
                      interactive={canAct}
                      dragging={drag?.cardId === card.id}
                      fresh={fresh.includes(card.id)}
                      untradable={isUntradable(card.id)}
                      onPointerDown={(event) => startPointerDrag(event, card.id)}
                      onClick={() => {
                        if (dragOnly || suppressClick.current || !canAct) return
                        if (targetSlot === null || targetSlot < 0) return
                        play(card.id, targetSlot)
                      }}
                    />
                  </motion.div>
                )
              })}
            </AnimatePresence>
          </div>
        ) : (
          <div className="spectator-hands spectator-hands--bottom">
            <div className="squad-hands">
              {bottomHandSeats.map((handSeat) => (
                <SquadHand
                  key={handSeat}
                  state={state}
                  seat={handSeat}
                  position="bottom"
                  active={state.status === 'playing' && state.turn === handSeat}
                  ping={pingForSeat(handSeat)}
                  onSelect={state.players[handSeat]?.name ? () => setSelectedSeat(handSeat) : undefined}
                />
              ))}
            </div>
          </div>
        )}

      </div>

      {isSpectator && <p className="spectator-note" role="note">SPECTATOR VIEW · READ ONLY</p>}

      <AnimatePresence>
        {activeSelectedSeat !== null && selectedPlayer && (
          <PlayerActionPopover
            key={activeSelectedSeat}
            player={selectedPlayer}
            seat={activeSelectedSeat}
            points={state.scores[activeSelectedSeat] ?? 0}
            status={selectedStatus}
            ping={pingForSeat(activeSelectedSeat)}
            myProfile={profile ?? null}
            cloudMode={cloudMode}
            incomingRequest={selectedIncomingRequest}
            friendBusy={Boolean(selectedIncomingRequest && friendBusyKey === `req:${selectedIncomingRequest.id}`)}
            friendError={friendError}
            friendVersion={friendVersion}
            onRespondFriend={(requestId, accept) => { void handleFriendResponse(requestId, accept) }}
            onFriendsChanged={() => { void refreshFriendsNow() }}
            onClose={() => setSelectedSeat(null)}
          />
        )}
      </AnimatePresence>

      {/* Bottom-right discard / trade cluster */}
      {!isSpectator && (
        <div className="trade-cluster">
        <motion.div
          data-discard-zone="true"
          className={`discard-plaque relative ${discardHighlighted ? 'is-over' : ''} ${discardInvalid ? 'is-invalid' : ''} ${canTrade ? '' : 'is-disabled'}`}
          animate={{ scale: discardHighlighted ? 1.05 : 1, rotate: -6 }}
          transition={{ type: 'spring', stiffness: 360, damping: 22 }}
        >
          <span className="discard-plaque-text">
            {state.scores[seat] < 1 ? (
              <span>NEED 1 POINT</span>
            ) : tradesLeft <= 0 ? (
              <span>NO TRADES LEFT</span>
            ) : (
              <>
                <span>DRAG HERE TO</span>
                <span>DISCARD AND</span>
                <span>DRAW</span>
              </>
            )}
          </span>
          <AnimatePresence>
            {discardBurst && (
              <motion.span
                key={discardBurst}
                className="discard-burst"
                initial={{ opacity: 1, scale: 0.3 }}
                animate={{ opacity: 0, scale: 2.2 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.6 }}
              />
            )}
          </AnimatePresence>
        </motion.div>
        <button
          className={`action-button trade-all-button ${canAct && playable.length === 0 ? 'is-ready' : ''}`}
          disabled={!canAct || playable.length > 0}
          onClick={tradeAll}
        >
          TRADE ALL {'&'} END TURN
        </button>
        {playable.length > 0 && <p className="action-caption">Requires no playable cards</p>}
        <p className="remaining-trades">Remaining trades: {tradesLeft}</p>
        <button
          className={`pass-button ${canAct && playable.length === 0 ? 'is-ready' : ''}`}
          disabled={!canAct || playable.length > 0}
          onClick={() => onAction({ type: 'pass', seat })}
        >
          PASS TURN
        </button>
        </div>
      )}

      <AnimatePresence>
        {rosterOpen && (
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="roster-drawer"
          >
            <div className="drawer-head">
              <span>LOBBY ROSTER</span>
              <button className="drawer-close" onClick={() => setRosterOpen(false)} aria-label="Close roster">✕</button>
            </div>
            <RosterList
              state={state}
              profile={profile ?? null}
              cloudMode={cloudMode}
              friendSnapshot={friendSnapshot}
              friendBusyKey={friendBusyKey}
              friendError={friendError}
              onRespondFriend={(requestId, accept) => { void handleFriendResponse(requestId, accept) }}
              onAddFriend={(targetProfileId) => { void handleAddFriendById(targetProfileId) }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {chatOpen && (
          <motion.div
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            className="chat-drawer"
          >
            <div className="drawer-head">
              <span>COMMS · SPECTATORS: {state.spectators?.length ?? 0}</span>
              <button className="drawer-close" onClick={() => setChatOpen(false)} aria-label="Close chat">✕</button>
            </div>
            <ChatPanel
              messages={chatMessages}
              onSend={(text) => sendChat(text, {
                senderId: playerId,
                name: chatName,
                glyphId: profile?.glyphId,
                role: isSpectator ? 'spectator' : 'player',
                seat: isSpectator ? undefined : seat,
              })}
              name={chatName}
              glyphId={profile?.glyphId}
              role={isSpectator ? 'spectator' : 'player'}
              seat={isSpectator ? undefined : seat}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {dragCard && (
          <div className={`drag-ghost ${dragOverSlot !== null || discardHighlighted ? 'is-valid-target' : ''}`} style={{ left: drag!.x, top: drag!.y }}>
            <Card card={dragCard} className="drag-ghost-card" />
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {flash && (
          <motion.div
            key={flash.token}
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8 }}
            className="flash-toast"
            role="status"
          >
            {flash.text}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {state.status === 'finished' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 backdrop-blur-sm"
          >
            <motion.div initial={{ scale: 0.85, y: 20 }} animate={{ scale: 1, y: 0 }} className="panel-frame p-5 text-center sm:p-10">
              <p className="font-rajdhani text-xs tracking-[0.5em] text-cyan-300/70">MATCH COMPLETE</p>
              <h2 className={`mt-2 font-chakra text-3xl font-bold tracking-[0.2em] sm:text-5xl ${state.winner === seat && !isSpectator ? 'text-cyan-200' : state.winner === null ? 'text-white' : 'text-red-300'}`}>
                {state.winner === null ? 'DRAW' : isSpectator ? `WINNER: ${state.players[state.winner]?.name ?? 'TENNO'}` : state.winner === seat ? 'VICTORY' : 'DEFEAT'}
              </h2>
              <p className="mt-3 font-rajdhani tracking-widest text-white/60">FINAL SCORE {state.scores.join(' — ')}</p>
              {!isSpectator && !canRematch && <p className="mt-3 font-rajdhani text-sm text-amber-200/80">Not enough chips for this room&apos;s stake</p>}
              {!isSpectator && (
                <button
                  className="action-button mt-7 w-full"
                  disabled={(isOnline && rematchVoted) || !canRematch}
                  onClick={requestRematch}
                >
                  {isOnline && rematchVoted ? 'WAITING FOR OPPONENT...' : 'REMATCH (SAME ROOM)'}
                </button>
              )}
              <button className="ghost-button mt-3 w-full" onClick={onLeave}>{isSpectator ? 'LEAVE SPECTATE' : 'LEAVE TO LOBBY'}</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSettings && (
          <SettingsModal
            code={state.code}
            gameMode={state.gameMode}
            onClose={() => setShowSettings(false)}
            onLeave={onLeave}
            profile={profile}
            onProfileChange={onProfileChange}
            onLogout={onLogout}
            transportLabel={
              connectionMode === 'p2p'
                ? 'P2P DIRECT'
                : connectionMode === 'cloud-fallback'
                  ? 'CLOUD FALLBACK'
                  : isCloudRoom
                    ? 'CLOUD ONLINE'
                    : isCloudAuthEnabled && experimentalP2p
                      ? 'EXPERIMENTAL P2P'
                      : (transportLabel ?? 'P2P / LOCAL MODE')
            }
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
            onOpenProfile={() => { setShowSettings(false); setShowProfile(true) }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showProfile && profile && (
          <ProfileModal
            profile={profile}
            onClose={() => setShowProfile(false)}
            onProfileChange={(next) => {
              onProfileChange?.(next)
              if (!next) setShowProfile(false)
            }}
            onOpenStore={() => { setShowProfile(false); setShowStore(true) }}
            onOpenFriends={() => { setShowProfile(false); setShowFriends(true) }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showFriends && profile && (
          <FriendsModal
            profile={profile}
            presence={friendPresence}
            inviteRoom={{
              code: state.code,
              gameMode: state.gameMode,
              playerCount: state.players.length,
              bet: state.bet ?? 0,
              transport: connectionMode === 'p2p' || (!connectionMode && !isCloudRoom) ? 'p2p' : 'cloud',
            }}
            onClose={() => setShowFriends(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showStore && (
          <ChipStoreModal
            balance={chips}
            adState={adState}
            onClose={() => setShowStore(false)}
            onGrant={grantChips}
            onAdClaimed={claimAd}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {disconnected && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-40 flex items-center justify-center bg-black/85 backdrop-blur-sm"
          >
            <motion.div initial={{ scale: 0.9, y: 16 }} animate={{ scale: 1, y: 0 }} className="panel-frame p-5 text-center sm:p-10">
              <p className="font-rajdhani text-xs tracking-[0.5em] text-red-300/80">CONNECTION LOST</p>
              <h2 className="mt-2 font-chakra text-2xl tracking-[0.2em] sm:text-4xl text-white">OPPONENT / HOST DISCONNECTED</h2>
              <p className="mt-3 font-rajdhani tracking-widest text-white/55">The other Tenno left the match.</p>
              <button className="action-button mt-7" onClick={onLeave}>RETURN</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  )
}
