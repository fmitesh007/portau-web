import { useState } from 'react'
import { motion } from 'framer-motion'
import { clampBet } from '../../lib/game/cards'

type Props = {
  chips: number
  confirmLabel: string
  lockZero?: boolean
  onConfirm: (bet: number) => void
  onClose: () => void
}

const PRESETS = [
  { label: 'CASUAL (0)', value: 0 },
  { label: '500', value: 500 },
  { label: '1,000', value: 1000 },
  { label: '5,000', value: 5000 },
  { label: '10,000', value: 10000 },
]

export function StakeModal({ chips, confirmLabel, lockZero = false, onConfirm, onClose }: Props) {
  const [preset, setPreset] = useState(0)
  const [custom, setCustom] = useState('')

  const bet = lockZero ? 0 : clampBet(custom === '' ? preset : Number(custom), chips)

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Match wager"
      className="store-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <motion.div
        initial={{ scale: 0.94, y: 18 }}
        animate={{ scale: 1, y: 0 }}
        className="store-panel relative flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden"
      >
        <header className="store-header wager-header">
          <div>
            <p className="store-title">MATCH WAGER</p>
            <p className="store-subtitle">SET YOUR STAKE BEFORE THE DUEL</p>
          </div>
          <p className="store-balance">◇ {chips.toLocaleString()} CHIPS</p>
          <button className="store-close" onClick={onClose} aria-label="Close wager">✕</button>
        </header>

        <div className="store-content">
          <p className="field-label">PREFERRED STAKE</p>
          <div className="stake-presets mt-2" aria-label="Stake presets">
            {PRESETS.map(({ label, value }) => (
              <button
                key={value}
                className={`stake-preset ${(lockZero ? value === 0 : bet === value) ? 'is-active' : ''}`}
                disabled={lockZero ? value > 0 : value > chips}
                onClick={() => { setPreset(value); setCustom('') }}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="mt-4 block">
            <span className="field-label">CUSTOM STAKE</span>
            <input
              className="field-input"
              type="number"
              min="0"
              step="1"
              inputMode="numeric"
              value={lockZero ? '' : custom}
              disabled={lockZero}
              onChange={(event) => setCustom(event.target.value)}
              placeholder={lockZero ? 'Locked to 0' : 'Custom chips'}
            />
          </label>
          <p className="lobby-stake-value mt-3">STAKE: ◇ {bet.toLocaleString()}</p>
          <p className="lobby-stake-warning">MAX: ◇ {chips.toLocaleString()}</p>
          {lockZero && (
            <p className="lobby-stake-warning experimental-stake-note">
              EXPERIMENTAL P2P · 0 STAKE ONLY (chips saved from Store/Ads still persist in Cloud)
            </p>
          )}
        </div>

        <footer className="store-footer">
          <button className="ghost-button" onClick={onClose}>CANCEL</button>
          <button className="action-button" onClick={() => onConfirm(lockZero ? 0 : clampBet(bet, chips))}>{confirmLabel}</button>
        </footer>
      </motion.div>
    </motion.div>
  )
}
