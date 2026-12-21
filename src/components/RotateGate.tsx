// Shown only in narrow portrait viewports; landscape phones use the desktop layout.
export function RotateGate() {
  return (
    <div className="rotate-gate" role="dialog" aria-label="Rotate your device">
      <div className="rotate-gate-inner">
        <svg viewBox="0 0 64 64" className="rotate-gate-icon" aria-hidden="true">
          <rect x="23" y="4" width="18" height="30" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M14 46a22 22 0 0 0 36 0" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M43 40l7 6-8 5" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
        <p className="font-chakra text-2xl font-bold tracking-[0.2em] text-cyan-100">ROTATE YOUR DEVICE</p>
        <p className="mt-3 font-rajdhani text-sm tracking-widest text-white/60">
          Turn your phone sideways to enter the arena.
        </p>
      </div>
    </div>
  )
}
