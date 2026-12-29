import { useState } from 'react'
import { motion } from 'framer-motion'
import type { GameMode, Profile } from '../../types/game'
import { AvatarFrame } from '../ui/AvatarFrame'
import { isCloudAuthEnabled } from '../../lib/transport'
import { AuthModal } from './AuthModal'

type Tab = 'how' | 'rules' | 'controls' | 'profile' | 'session'
type Props = {
  code: string
  gameMode: GameMode
  dragOnly: boolean
  onDragOnlyChange: (value: boolean) => void
  turnTimer: boolean
  onTurnTimerChange: (value: boolean) => void
  sfxEnabled: boolean
  onSfxEnabledChange: (value: boolean) => void
  chatToastsEnabled: boolean
  onChatToastsEnabledChange: (value: boolean) => void
  experimentalP2pEnabled?: boolean
  onExperimentalP2pChange?: (value: boolean) => void
  onOpenProfile?: () => void
  onClose: () => void
  onLeave: () => void
  profile?: Profile | null
  onProfileChange?: (profile: Profile) => void
  onLogout?: () => void
  transportLabel?: string
}

const HOW = [
  'Match a card to its rank slot (A → K). Jokers fit any open slot.',
  'Playing a card or stealing a Joker ends your turn and refills your hand to 4.',
  'Score 2 outside two cards, 4 between uneven gaps, and 7 when centred.',
  'Drag a card to DISCARD AND DRAW to trade it: costs 1 point, up to 4 trades per turn, and does not end your turn.',
  'Freshly drawn cards cannot be traded again in the same turn.',
  'With no playable cards, use TRADE ALL & END TURN to swap your hand for 4 new cards.',
  'Hold the real card for a Joker-occupied slot? Play it to steal the Joker for 0 points.',
]

const RULES = [
  'Deck: 52 rank cards (4 suits × A–K) plus 4 Jokers. Suits do not affect play.',
  'Board: 13 ordered slots, A through K. One random non-Joker card opens the match.',
  '2 points when the card is not between two occupied slots (always true for Ace and King).',
  '4 points when between two occupied slots at unequal distances.',
  '7 points when between two occupied slots at equal distances.',
  'Jokers may be played to any open slot and score the same as a real card.',
  'A real card matching a Joker slot steals that Joker into your hand: 0 points, turn ends.',
  'Trade 1 Card: costs 1 point, up to 4 trades per turn; freshly drawn cards cannot be traded again in the same turn.',
  'Trade All is available only with no playable cards, costs 0 points, and ends the turn.',
  'Pass Turn is disabled while you hold a playable card, including a Joker.',
  'The match ends when all 13 slots are filled. Highest score wins.',
]

const TABS: [Tab, string][] = [
  ['how', 'HOW TO PLAY'],
  ['rules', 'RULES'],
  ['controls', 'CONTROLS / GAMEPLAY'],
  ['profile', 'PROFILE'],
  ['session', 'SESSION'],
]

export function SettingsModal({ code, gameMode, dragOnly, onDragOnlyChange, turnTimer, onTurnTimerChange, sfxEnabled, onSfxEnabledChange, chatToastsEnabled, onChatToastsEnabledChange, experimentalP2pEnabled = false, onExperimentalP2pChange, onOpenProfile, onClose, onLeave, profile, onProfileChange, onLogout, transportLabel }: Props) {
  const [tab, setTab] = useState<Tab>('how')
  const modeLabel = gameMode === 'blind_hand' ? 'BLIND HAND' : 'STANDARD'

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Game settings"
      className="store-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <motion.div
        initial={{ scale: 0.94, y: 18 }}
        animate={{ scale: 1, y: 0 }}
        className="store-panel settings-panel relative flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden"
      >
        <header className="store-header">
          <div>
            <p className="store-title">SETTINGS</p>
            <p className="store-subtitle">PORTAU · WARFRAME UPDATE 45</p>
          </div>
          <button className="store-close" onClick={onClose} aria-label="Close settings">✕</button>
        </header>

        <div className={`store-body ${tab === 'profile' && !profile ? 'is-single' : ''}`}>
          <nav className="store-tabs" aria-label="Settings sections">
            {TABS.map(([id, label]) => (
              <button key={id} className={`store-tab ${tab === id ? 'is-active' : ''}`} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </nav>

          <div className="store-content">
            {(tab === 'how' || tab === 'rules') && (
              <section>
                <p className="store-section-title">{tab === 'how' ? 'QUICK GUIDE' : 'OFFICIAL RULES SUMMARY'}</p>
                <ol className="settings-list">
                  {(tab === 'how' ? HOW : RULES).map((line, index) => (
                    <li key={line} className="settings-row">
                      <span className="settings-index">{String(index + 1).padStart(2, '0')}</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {tab === 'controls' && (
              <section className="settings-session">
                <p className="store-section-title">CONTROLS / GAMEPLAY</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={turnTimer}
                  className={`settings-toggle ${turnTimer ? 'is-on' : ''}`}
                  onClick={() => onTurnTimerChange(!turnTimer)}
                >
                  <span className="settings-key">TURN TIMER (45S)</span>
                  <span className="settings-toggle-state">{turnTimer ? 'ON' : 'OFF'}</span>
                </button>
                <p className="settings-hint">ON: 45 seconds per turn, auto-ends turn on timeout. OFF: unlimited turn time.</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dragOnly}
                  className={`settings-toggle ${dragOnly ? 'is-on' : ''}`}
                  onClick={() => onDragOnlyChange(!dragOnly)}
                >
                  <span className="settings-key">DRAG AND DROP ONLY</span>
                  <span className="settings-toggle-state">{dragOnly ? 'ON' : 'OFF'}</span>
                </button>
                <p className="settings-hint">OFF: click a card to auto-play, or drag it. ON: cards can only be played by dragging.</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sfxEnabled}
                  className={`settings-toggle ${sfxEnabled ? 'is-on' : ''}`}
                  onClick={() => onSfxEnabledChange(!sfxEnabled)}
                >
                  <span className="settings-key">SOUND EFFECTS</span>
                  <span className="settings-toggle-state">{sfxEnabled ? 'ON' : 'OFF'}</span>
                </button>
                <p className="settings-hint">Play sci-fi UI sounds for turns, cards, trades, chat, and invites.</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={chatToastsEnabled}
                  className={`settings-toggle ${chatToastsEnabled ? 'is-on' : ''}`}
                  onClick={() => onChatToastsEnabledChange(!chatToastsEnabled)}
                >
                  <span className="settings-key">CHAT TOASTS</span>
                  <span className="settings-toggle-state">{chatToastsEnabled ? 'ON' : 'OFF'}</span>
                </button>
                <p className="settings-hint">Show a small top-right alert when another player sends a chat message.</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={experimentalP2pEnabled}
                  disabled={!isCloudAuthEnabled || !onExperimentalP2pChange}
                  className={`settings-toggle ${experimentalP2pEnabled ? 'is-on' : ''}`}
                  onClick={() => onExperimentalP2pChange?.(!experimentalP2pEnabled)}
                >
                  <span className="settings-key">EXPERIMENTAL P2P (0 STAKE)</span>
                  <span className="settings-toggle-state">{experimentalP2pEnabled ? 'ON' : 'OFF'}</span>
                </button>
                <p className="settings-hint">ON: Use direct WebRTC (PeerJS) for matchmaking/gameplay even with Cloud online accounts. Stake is locked to 0 chips. OFF: Use normal Cloud Realtime gameplay.</p>
                <p className="settings-hint">
                  {isCloudAuthEnabled
                    ? 'HOW TO USE: Best for friends on same Wi-Fi / good NAT. 0 stake only.'
                    : 'Already in P2P / Local mode.'}
                </p>
              </section>
            )}

            {tab === 'profile' && (
              <section className="settings-session">
                {profile ? (
                  <>
                    <div className="settings-row">
                      <span className="settings-key">TENNO ID</span>
                      <span className="settings-value">{profile.username}</span>
                    </div>
                    <div className="settings-row">
                      <span className="settings-key">CHIPS</span>
                      <span className="settings-value">{profile.chips.toLocaleString()}</span>
                    </div>
                    <div className="settings-profile-summary">
                      <AvatarFrame variant="cyan" className="h-10 w-10" glyphId={profile.glyphId} avatarUrl={profile.avatarUrl} />
                      <span className="settings-hint">{profile.isGuest ? 'Guest profile — saved on this device only.' : 'Full account'}</span>
                    </div>
                    <button className="store-button" onClick={onOpenProfile}>OPEN PROFILE PANEL</button>
                  </>
                ) : (
                  <AuthModal
                    embedded
                    profile={null}
                    onProfileChange={(next) => onProfileChange?.(next)}
                    onLogout={onLogout}
                  />
                )}
              </section>
            )}

            {tab === 'session' && (
              <section className="settings-session">
                {transportLabel && (
                  <div className="settings-row">
                    <span className="settings-key">TRANSPORT</span>
                    <span className={`transport-badge ${transportLabel === 'CLOUD ONLINE' ? '' : 'is-p2p'}`}>{transportLabel}</span>
                  </div>
                )}
                <div className="settings-row">
                  <span className="settings-key">ROOM CODE</span>
                  <span className="settings-value">{code}</span>
                </div>
                <div className="settings-row">
                  <span className="settings-key">ACTIVE MODE</span>
                  <span className={`settings-mode ${gameMode === 'blind_hand' ? 'is-blind' : ''}`}>MODE: {modeLabel}</span>
                </div>
                {gameMode === 'blind_hand' && (
                  <p className="settings-hint">Opponent cards stay face-down until played. Rank and suit never enter the DOM.</p>
                )}
                <div className="settings-disclaimer">
                  <p className="settings-key">DISCLAIMER</p>
                  <p className="settings-disclaimer-text">
                    Unofficial fan-made project. Not affiliated with, endorsed by, or associated with Digital Extremes Ltd. or Warframe. Warframe is a trademark of Digital Extremes Ltd.
                  </p>
                </div>
                <button className="store-button settings-leave" onClick={onLeave}>LEAVE ROOM</button>
              </section>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  )
}
