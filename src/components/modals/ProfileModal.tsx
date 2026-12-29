import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { Profile } from '../../types/game'
import { changePassword, logout, updateUsername } from '../../lib/profile/auth'
import { USERNAME_HINT } from '../../lib/profile/username'
import { AvatarFrame } from '../ui/AvatarFrame'
import { AvatarGlyphPicker } from '../ui/AvatarGlyphPicker'
import { AuthModal } from './AuthModal'

type Props = {
  profile: Profile
  onClose: () => void
  onProfileChange: (profile: Profile | null) => void
  onOpenStore: () => void
  onOpenFriends?: () => void
}

export function ProfileModal({ profile, onClose, onProfileChange, onOpenStore, onOpenFriends }: Props) {
  const [username, setUsername] = useState(profile.username)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showAuth, setShowAuth] = useState(false)

  const saveUsername = async () => {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const next = await updateUsername(profile, username)
      onProfileChange(next)
      setUsername(next.username)
      setNotice('Username saved')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save username')
    } finally {
      setBusy(false)
    }
  }

  const savePassword = async () => {
    setError('')
    setNotice('')
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match')
      return
    }
    setBusy(true)
    try {
      await changePassword(profile, currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setNotice('Password updated')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password')
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    setError('')
    setBusy(true)
    try {
      await logout()
      onProfileChange(null)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out')
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Profile"
      className="store-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <motion.div
        initial={{ scale: 0.94, y: 18 }}
        animate={{ scale: 1, y: 0 }}
        className="profile-panel"
      >
        <header className="profile-header">
          <AvatarFrame variant="cyan" className="profile-avatar h-16 w-16" glyphId={profile.glyphId} avatarUrl={profile.avatarUrl} />
          <div className="profile-headline">
            <p className="profile-title">{profile.username}</p>
            <p className="profile-chips">◇ {profile.chips.toLocaleString()} CHIPS</p>
            <button className="store-button profile-store-button" onClick={onOpenStore}>ADD CHIPS / STORE</button>
          </div>
          <button className="store-close profile-close" onClick={onClose} aria-label="Close profile">✕</button>
        </header>

        <div className="profile-body">
          {error && <p className="profile-message is-error" role="alert">{error}</p>}
          {notice && <p className="profile-message is-notice" role="status">{notice}</p>}

          <section className="profile-section">
            <p className="store-section-title">IDENTITY / AVATAR</p>
            <AvatarGlyphPicker
              profile={profile}
              onChange={(next) => {
                setError('')
                setNotice('Avatar updated')
                onProfileChange(next)
              }}
            />
            <label className="block">
              <span className="field-label">USERNAME</span>
              <input
                className="field-input"
                value={username}
                maxLength={30}
                autoCapitalize="none"
                autoComplete="username"
                onChange={(event) => setUsername(event.target.value)}
                placeholder="Your Tenno name"
              />
              <span className="field-hint">{USERNAME_HINT}</span>
            </label>
            <button className="store-button" disabled={busy} onClick={() => void saveUsername()}>SAVE USERNAME</button>
          </section>

          <section className="profile-section">
            <p className="store-section-title">SECURITY / PASSWORD</p>
            {profile.isGuest && <p className="settings-hint">Create a full account to set a password.</p>}
            <label className="block">
              <span className="field-label">CURRENT PASSWORD</span>
              <input
                className="field-input"
                type="password"
                value={currentPassword}
                autoComplete="current-password"
                disabled={busy || Boolean(profile.isGuest)}
                onChange={(event) => setCurrentPassword(event.target.value)}
                placeholder="Current password"
              />
            </label>
            <label className="block">
              <span className="field-label">NEW PASSWORD</span>
              <input
                className="field-input"
                type="password"
                value={newPassword}
                autoComplete="new-password"
                disabled={busy || Boolean(profile.isGuest)}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder="At least 6 characters"
              />
            </label>
            <label className="block">
              <span className="field-label">CONFIRM NEW PASSWORD</span>
              <input
                className="field-input"
                type="password"
                value={confirmPassword}
                autoComplete="new-password"
                disabled={busy || Boolean(profile.isGuest)}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Repeat new password"
              />
            </label>
            <button className="store-button" disabled={busy || Boolean(profile.isGuest)} onClick={() => void savePassword()}>UPDATE PASSWORD</button>
          </section>

          {/* TODO(email/OTP): wire Supabase Auth once email delivery is configured:
              await supabase.auth.updateUser({ email })
              await supabase.auth.signInWithOtp({ email })
              await supabase.auth.verifyOtp({ email, token, type: 'email' })
              await supabase.auth.resetPasswordForEmail(email)
          */}
          <section className="profile-section is-disabled" aria-disabled="true">
            <p className="store-section-title">EMAIL &amp; RECOVERY (COMING SOON)</p>
            <label className="block">
              <span className="field-label">EMAIL ADDRESS</span>
              <input
                className="field-input"
                disabled
                readOnly
                value=""
                placeholder="Email, OTP login, and password reset will be added soon."
              />
            </label>
          </section>

          <section className="profile-section">
            <p className="store-section-title">ACCOUNT ACTIONS</p>
            {onOpenFriends && (
              <button className="store-button" disabled={busy} onClick={onOpenFriends}>FRIENDS</button>
            )}
            {profile.isGuest && (
              <>
                <p className="settings-hint">Guest profile — chips saved on this device only.</p>
                <button className="store-button" disabled={busy} onClick={() => setShowAuth(true)}>CREATE ACCOUNT / SIGN IN</button>
              </>
            )}
            <button className="store-button settings-leave" disabled={busy} onClick={() => void signOut()}>SIGN OUT</button>
          </section>
        </div>
      </motion.div>

      <AnimatePresence>
        {showAuth && (
          <AuthModal
            profile={null}
            onProfileChange={(next) => { onProfileChange(next); setShowAuth(false); onClose() }}
            onLogout={() => { onProfileChange(null); setShowAuth(false); onClose() }}
            onClose={() => setShowAuth(false)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  )
}
