import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AdPlaceholderModal } from './AdPlaceholderModal'

type Tab = 'rewarded' | 'packs' | 'supply'
type AdState = { claims: number; cooldownUntil: number }
type Pack = { name: string; chips: number; price: string; description: string; best?: boolean }

type Props = {
  balance: number
  adState: AdState
  onClose: () => void
  onGrant: (amount: number) => void
  onAdClaimed: () => void
}

const AD_REWARD = 5_000
const AD_DAILY_LIMIT = 3
const AD_COOLDOWN_MS = 30_000

const PACKS: Pack[] = [
  { name: 'STARTER CACHE', chips: 10_000, price: '$0.99', description: 'A compact reserve for a fresh Tenno.' },
  { name: 'OROKIN VAULT', chips: 50_000, price: '$4.99', description: 'Sealed Orokin supply with a generous yield.', best: true },
  { name: 'TAU SOVEREIGN HOARD', chips: 250_000, price: '$19.99', description: 'A sovereign cache for the truly committed.' },
]

const TABS: [Tab, string][] = [
  ['rewarded', 'REWARDED OFFERS'],
  ['packs', 'CHIP PACKS'],
  ['supply', 'SUPPLY BUNDLES'],
]

export function ChipStoreModal({ balance, adState, onClose, onGrant, onAdClaimed }: Props) {
  const [tab, setTab] = useState<Tab>('rewarded')
  const [showAd, setShowAd] = useState(false)
  const [pendingPack, setPendingPack] = useState<Pack | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const cooldown = Math.max(0, Math.ceil((adState.cooldownUntil - now) / 1000))
  const limitReached = adState.claims >= AD_DAILY_LIMIT
  const adReady = !limitReached && cooldown === 0
  const adStatus = limitReached ? 'DAILY LIMIT REACHED' : cooldown > 0 ? `NEXT AD IN ${cooldown}s` : 'READY'

  const claimAd = () => {
    setShowAd(false)
    onAdClaimed()
    onGrant(AD_REWARD)
    onClose()
  }

  const confirmPurchase = () => {
    if (!pendingPack) return
    const amount = pendingPack.chips
    setPendingPack(null)
    onGrant(amount)
    onClose()
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Tau Market chip store"
      className="store-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-3 sm:p-6"
    >
      <motion.div
        initial={{ scale: 0.94, y: 24 }}
        animate={{ scale: 1, y: 0 }}
        className="store-panel relative flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden"
      >
        <header className="store-header">
          <div>
            <p className="store-title">TAU MARKET</p>
            <p className="store-subtitle">CHIPS & SUPPLY CACHE</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="store-balance">◇ {balance.toLocaleString()} CHIPS</span>
            <button className="store-close" onClick={onClose} aria-label="Close store">[ X ]</button>
          </div>
        </header>

        <div className="store-body">
          <nav className="store-tabs" aria-label="Store categories">
            {TABS.map(([id, label]) => (
              <button key={id} className={`store-tab ${tab === id ? 'is-active' : ''}`} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </nav>

          <div className="store-content">
            {tab === 'rewarded' && (
              <section className="store-grid">
                <motion.article
                  className="store-feature"
                  initial={{ boxShadow: '0 0 12px rgba(0,216,255,0.25)' }}
                  animate={{ boxShadow: ['0 0 12px rgba(0,216,255,0.25)', '0 0 34px rgba(0,216,255,0.65)', '0 0 12px rgba(0,216,255,0.25)'] }}
                  transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
                >
                  <span className="feature-glow" aria-hidden="true" />
                  <p className="font-rajdhani text-[11px] tracking-[0.35em] text-cyan-300/70">FEATURED TRANSMISSION</p>
                  <h3 className="mt-2 font-chakra text-2xl font-bold tracking-widest text-white">FREE CHIP TRANSMISSION</h3>
                  <p className="mt-3 font-rajdhani text-xl font-bold tracking-widest text-cyan-200">◇ +5,000 CHIPS</p>
                  <p className="mt-2 max-w-md font-rajdhani text-sm leading-relaxed tracking-wide text-white/60">
                    Watch a short sponsored transmission to earn 5,000 chips instantly.
                  </p>
                  <div className="mt-4 flex items-center gap-3">
                    <span className={`store-status ${adReady ? 'is-ready' : ''}`}>{adStatus}</span>
                    <span className="font-rajdhani text-[11px] tracking-widest text-white/30">{adState.claims}/{AD_DAILY_LIMIT} CLAIMED</span>
                  </div>
                  <button className="store-button mt-5" disabled={!adReady} onClick={() => setShowAd(true)}>
                    [ ▶ WATCH AD — EARN 5,000 ]
                  </button>
                </motion.article>

                <aside className="store-note">
                  <p className="font-chakra text-lg tracking-widest text-white/85">DARVO SAYS:</p>
                  <p className="mt-2 font-rajdhani text-sm leading-relaxed tracking-wide text-white/50">
                    “Extra chips, no effort. The Void is generous when you watch closely, Tenno.”
                  </p>
                  <p className="mt-4 font-rajdhani text-[11px] tracking-widest text-cyan-300/50">REWARDS SYNC TO YOUR SESSION</p>
                </aside>
              </section>
            )}

            {tab === 'packs' && (
              <section>
                <p className="store-section-title">CHIP PACKS</p>
                <div className="pack-grid">
                  {PACKS.map((pack) => (
                    <article key={pack.name} className={`store-card ${pack.best ? 'is-best' : ''}`}>
                      {pack.best && <span className="store-tag">BEST VALUE</span>}
                      <svg viewBox="0 0 24 24" className="store-icon" fill="currentColor" aria-hidden="true">
                        <path d="M12 1 22 12 12 23 2 12Z" opacity="0.85" />
                        <path d="M12 5 18 12 12 19 6 12Z" fill="#0b2027" />
                      </svg>
                      <h3 className="mt-3 font-chakra text-base font-bold tracking-widest text-white">{pack.name}</h3>
                      <p className="mt-1 font-rajdhani text-lg font-bold tracking-widest text-cyan-200">◇ {pack.chips.toLocaleString()} CHIPS</p>
                      <p className="mt-2 min-h-[3rem] font-rajdhani text-xs leading-relaxed tracking-wide text-white/45">{pack.description}</p>
                      <p className="mt-2 font-rajdhani text-sm font-bold tracking-widest text-amber-200/80">{pack.price}</p>
                      <button className="store-button mt-3 w-full" onClick={() => setPendingPack(pack)}>[ PURCHASE ]</button>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {tab === 'supply' && (
              <section className="store-empty">
                <p className="font-chakra text-2xl tracking-widest text-white/70">SUPPLY BUNDLES</p>
                <p className="mt-2 font-rajdhani text-sm tracking-widest text-white/35">STOCK ARRIVING IN THE NEXT TRANSMISSION.</p>
              </section>
            )}
          </div>
        </div>

        <AnimatePresence>
          {pendingPack && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="checkout-backdrop"
            >
              <motion.div
                initial={{ scale: 0.9, y: 16 }}
                animate={{ scale: 1, y: 0 }}
                className="panel-frame checkout-panel"
              >
                <p className="font-rajdhani text-[11px] tracking-[0.3em] text-amber-200/80">SIMULATED PURCHASE — NO REAL CHARGE</p>
                <h3 className="mt-2 font-chakra text-xl font-bold tracking-widest text-white">{pendingPack.name}</h3>
                <p className="mt-2 font-rajdhani text-lg tracking-widest text-cyan-200">◇ {pendingPack.chips.toLocaleString()} CHIPS · {pendingPack.price}</p>
                {/* TODO: Integrate Stripe / Warframe-style payment provider */}
                <div className="mt-6 flex justify-center gap-3">
                  <button className="ghost-button" onClick={() => setPendingPack(null)}>CANCEL</button>
                  <button className="action-button" onClick={confirmPurchase}>CONFIRM PURCHASE</button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showAd && (
            <AdPlaceholderModal
              onClose={() => setShowAd(false)}
              onClaim={claimAd}
            />
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  )
}
