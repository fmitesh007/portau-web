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

  return (
    <button className="ghost-button fullscreen-button" onClick={toggle} aria-label={active ? 'Exit fullscreen' : 'Enter fullscreen'} aria-pressed={active}>
      {active ? '[ ⛶ EXIT ]' : '[ ⛶ FULLSCREEN ]'}
    </button>
  )
}
