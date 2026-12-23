import { useRef, useState } from 'react'
import type { Profile } from '../../types/game'
import { saveProfile, uploadAvatar } from '../../lib/profile/auth'
import { AvatarFrame, GLYPHS } from './AvatarFrame'

type Props = {
  profile: Profile
  onChange: (profile: Profile) => void
}

export function AvatarGlyphPicker({ profile, onChange }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const apply = async (next: Profile) => {
    setBusy(true)
    setError('')
    try {
      await saveProfile(next)
      onChange(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the avatar')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <p className="store-section-title">AVATAR / GLYPH</p>
      <div className="glyph-grid">
        {GLYPHS.map((glyph) => (
          <button
            key={glyph.id}
            className={`glyph-option ${!profile.avatarUrl && profile.glyphId === glyph.id ? 'is-active' : ''}`}
            disabled={busy}
            onClick={() => void apply({ ...profile, glyphId: glyph.id, avatarUrl: undefined })}
            title={glyph.label}
          >
            <AvatarFrame variant="cyan" className="h-10 w-10" glyphId={glyph.id} />
            <span>{glyph.label}</span>
          </button>
        ))}
      </div>
      <div className="glyph-actions">
        <button className="ghost-button" disabled={busy || Boolean(profile.isGuest)} onClick={() => fileRef.current?.click()}>
          UPLOAD AVATAR
        </button>
        <button
          className="ghost-button"
          disabled={busy || !profile.avatarUrl}
          onClick={() => void apply({ ...profile, avatarUrl: undefined })}
        >
          REMOVE UPLOAD
        </button>
        <input
          ref={fileRef}
          className="hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (!file) return
            setBusy(true)
            setError('')
            void uploadAvatar(profile, file)
              .then(onChange)
              .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Upload failed'))
              .finally(() => { setBusy(false); event.target.value = '' })
          }}
        />
      </div>
      {profile.isGuest && <p className="settings-hint">Uploads are stored locally while signed out.</p>}
      {error && <p className="mt-2 font-rajdhani text-sm text-red-300" role="alert">{error}</p>}
    </section>
  )
}
