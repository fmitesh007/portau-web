import { useEffect, useState } from 'react'

export function FullscreenButton() {
  const [active, setActive] = useState(false)

  useEffect(() => {
    const sync = () => setActive(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  const toggle = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
      return
    }
    void document.documentElement.requestFullscreen?.().catch(() => {})
    // Mobile browsers only allow orientation lock from fullscreen; best effort.
    const lock = (screen.orientation as { lock?: (value: string) => Promise<void> } | undefined)?.lock
    void lock?.('landscape')?.catch(() => {})
  }

  const label = active ? 'Exit fullscreen' : 'Enter fullscreen'
  return (
    <button
      type="button"
      className="hud-toggle hud-icon fullscreen-button"
      onClick={toggle}
      aria-label={label}
      aria-pressed={active}
      title={label}
    >
      <svg viewBox="0 0 24 24" className="hud-icon-svg" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {active ? (
          <>
            <path d="M9 4v5H4" />
            <path d="M15 4v5h5" />
            <path d="M9 20v-5H4" />
            <path d="M15 20v-5h5" />
          </>
        ) : (
          <>
            <path d="M4 9V4h5" />
            <path d="M20 9V4h-5" />
            <path d="M4 15v5h5" />
            <path d="M20 15v5h-5" />
          </>
        )}
      </svg>
    </button>
  )
}
