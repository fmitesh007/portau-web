import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'

type Props = { onClose: () => void; onClaim: () => void }

const DURATION = 5

export function AdPlaceholderModal({ onClose, onClaim }: Props) {
  const [remaining, setRemaining] = useState(DURATION)

  useEffect(() => {
    if (remaining <= 0) return
    const timer = window.setTimeout(() => setRemaining((value) => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [remaining])

  const ready = remaining <= 0
  const progress = ((DURATION - remaining) / DURATION) * 100

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Simulated ad transmission"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ scale: 0.9, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        className="panel-frame ad-frame relative w-full max-w-md overflow-hidden p-7 text-center"
      >
        <span className="ad-scan" aria-hidden="true" />
        <p className="font-rajdhani text-xs tracking-[0.35em] text-cyan-300/70">SIMULATED AD TRANSMISSION</p>
        <h2 className="mt-2 font-chakra text-2xl font-bold tracking-widest text-white">TAU SIGNAL BOOST</h2>

        <div className="ad-stage my-6 flex h-28 items-center justify-center gap-5 rounded border border-cyan-400/25">
          <svg viewBox="0 0 100 100" className={`h-20 w-20 ${ready ? 'text-cyan-200' : 'text-cyan-400/70'}`} fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M50 6 88 50 50 94 12 50Z" strokeWidth="3" />
            <path d="M50 18 76 50 50 82 24 50Z" strokeWidth="1.4" opacity="0.7" />
            <path d="M50 32 64 50 50 68 36 50Z" fill="currentColor" stroke="none" opacity={ready ? 0.85 : 0.4} />
            <path d="M6 50h14M80 50h14M50 0v14M50 86v14" strokeWidth="2" />
          </svg>
          <div className="text-left">
            {ready ? (
              <span className="font-rajdhani text-lg tracking-[0.25em] text-cyan-200">TRANSMISSION COMPLETE</span>
            ) : (
              <span className="font-rajdhani text-lg tracking-[0.25em] text-cyan-200/80">AD PLAYING... {remaining}s</span>
            )}
            <p className="mt-1 font-rajdhani text-[11px] tracking-[0.2em] text-white/40">◇ +5,000 CHIPS</p>
          </div>
        </div>

        <div className="ad-progress h-1.5 overflow-hidden rounded bg-cyan-950">
          <motion.div
            className="h-full bg-gradient-to-r from-[#b02a22] via-[#00d8ff] to-[#8ff6ff]"
            initial={{ width: '0%' }}
            animate={{ width: `${progress}%` }}
            transition={{ ease: 'linear', duration: 0.3 }}
          />
        </div>

        <div className="mt-6 flex justify-center gap-3">
          <button className="ghost-button" onClick={onClose}>CLOSE</button>
          <button className="action-button" disabled={!ready} onClick={onClaim}>CLAIM +5,000 CHIPS</button>
        </div>

        {/* TODO: Replace with Ezoic Game SDK rewardedBreak() */}
        <p className="mt-4 font-rajdhani text-[11px] tracking-wider text-white/35">Placeholder ad — no external SDK wired.</p>
      </motion.div>
    </motion.div>
  )
}
