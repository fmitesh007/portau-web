import { useState } from 'react'
import { motion } from 'framer-motion'
import type { Profile } from '../../types/game'
import { continueAsGuest, login, logout, register } from '../../lib/profile/auth'
import { USERNAME_HINT } from '../../lib/profile/username'
import { AvatarFrame } from '../ui/AvatarFrame'

type Props = {
  profile: Profile | null
  onProfileChange: (profile: Profile) => void
  onClose?: () => void
  onLogout?: () => void
  embedded?: boolean
}

type Tab = 'register' | 'signin'

export function AuthModal({ profile, onProfileChange, onClose, onLogout, embedded = false }: Props) {
  const [tab, setTab] = useState<Tab>('register')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    setError('')
    if (tab === 'register' && password !== confirm) {
      setError('Passwords do not match')
      return
    }
    setBusy(true)
    try {
      const next = tab === 'signin'
        ? await login(username, password)
        : await register(username, password)
      onProfileChange(next)
      onClose?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setBusy(false)
    }
  }

  const guest = async () => {
    setError('')
    setBusy(true)
    try {
      onProfileChange(await continueAsGuest(username))
      onClose?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start guest session')
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    setError('')
    setBusy(true)
    try {
      await logout()
      onLogout?.()
      onClose?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out')
    } finally {
      setBusy(false)
    }
  }

  const body = (
    <div className={`store-panel auth-panel ${embedded ? 'auth-inline' : 'auth-modal'}`}>
      <header className="auth-header">
        <div>
          <p className="auth-title">{profile ? 'ACCOUNT' : 'ENTER THE ORIGIN SYSTEM'}</p>
          <p className="auth-subtitle">{profile ? 'SAVE CHIPS ACROSS SESSIONS' : 'SIGN IN OR CREATE ACCOUNT'}</p>
        </div>
        {onClose && <button className="store-close" onClick={onClose} aria-label="Close account panel">✕</button>}
      </header>

      <div className="auth-content">
        {profile ? (
          <section className="settings-session">
            <div className="auth-profile-row">
              <AvatarFrame variant="cyan" className="h-14 w-14" glyphId={profile.glyphId} avatarUrl={profile.avatarUrl} />
              <div>
                <p className="font-chakra text-xl tracking-widest text-white">{profile.username}</p>
                <p className="font-rajdhani text-xs tracking-widest text-cyan-200/70">
                  {profile.isGuest ? 'GUEST / OFFLINE' : 'SIGNED IN'} · {profile.chips.toLocaleString()} CHIPS
                </p>
              </div>
            </div>
            <button className="store-button settings-leave" disabled={busy} onClick={() => void signOut()}>SIGN OUT</button>
          </section>
        ) : (
          <>
            <p className="auth-welcome">Create an account or sign in to save your chips across matches.</p>
            <nav className="auth-tabs" aria-label="Account actions">
              {([['register', 'CREATE ACCOUNT'], ['signin', 'SIGN IN']] as [Tab, string][]).map(([id, label]) => (
                <button key={id} className={`store-tab ${tab === id ? 'is-active' : ''}`} onClick={() => { setTab(id); setError('') }}>
                  {label}
                </button>
              ))}
            </nav>
            <div className="auth-form">
              <label className="block">
                <span className="field-label">USERNAME</span>
                <input className="field-input" value={username} maxLength={30} autoCapitalize="none" autoComplete="username" onChange={(event) => setUsername(event.target.value)} placeholder="Your Tenno name" />
                {tab === 'register' && <span className="field-hint">{USERNAME_HINT}</span>}
              </label>
              <label className="block">
                <span className="field-label">PASSWORD</span>
                <input className="field-input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 6 characters" onKeyDown={(event) => { if (event.key === 'Enter') void submit() }} />
              </label>
              {tab === 'register' && (
                <label className="block">
                  <span className="field-label">CONFIRM PASSWORD</span>
                  <input className="field-input" type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Repeat password" />
                </label>
              )}
              {error && <p className="font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
              <button className="store-button" disabled={busy} onClick={() => void submit()}>
                {busy ? 'PLEASE WAIT...' : tab === 'signin' ? 'SIGN IN' : 'CREATE ACCOUNT'}
              </button>
              <button className="ghost-button auth-guest" disabled={busy} onClick={() => void guest()}>
                CONTINUE AS GUEST <span>(chips saved on this device only)</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )

  if (embedded) return body

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Account"
      className="store-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}
    >
      <motion.div initial={{ scale: 0.94, y: 18 }} animate={{ scale: 1, y: 0 }} className="auth-modal-wrap">
        {body}
      </motion.div>
    </motion.div>
  )
}
