// Synthesized Web Audio SFX: no external audio assets, unlocked on the first gesture.
export const SFX_STORAGE_KEY = 'portau.sfx'

export function isSfxEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    return localStorage.getItem(SFX_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setSfxEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SFX_STORAGE_KEY, String(enabled))
  } catch {
    // Storage can be unavailable in private/embedded contexts; audio still follows default.
  }
}

type AudioCtor = typeof AudioContext

let ctx: AudioContext | null = null

function ensureContext(): AudioContext | null {
  if (ctx) return ctx
  if (typeof window === 'undefined') return null
  const win = window as typeof window & { webkitAudioContext?: AudioCtor }
  const Ctor = win.AudioContext ?? win.webkitAudioContext
  if (!Ctor) return null
  try {
    ctx = new Ctor()
  } catch {
    return null
  }
  return ctx
}

function unlockAudio(): void {
  const context = ensureContext()
  if (!context) return
  if (context.state === 'suspended') void context.resume().catch(() => {})
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true })
  window.addEventListener('keydown', unlockAudio, { capture: true })
  window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true })
}

type Note = {
  freq: number
  at: number
  dur: number
  type?: OscillatorType
  gain?: number
  sweepTo?: number
}

function play(notes: Note[]): void {
  if (!isSfxEnabled()) return
  const context = ensureContext()
  if (!context) return
  if (context.state === 'suspended') void context.resume().catch(() => {})
  try {
    const base = context.currentTime + 0.01
    for (const note of notes) {
      const osc = context.createOscillator()
      const amp = context.createGain()
      const start = base + note.at
      const end = start + note.dur
      const peak = note.gain ?? 0.06
      osc.type = note.type ?? 'sine'
      osc.frequency.setValueAtTime(Math.max(20, note.freq), start)
      if (note.sweepTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, note.sweepTo), end)
      amp.gain.setValueAtTime(0.0001, start)
      amp.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.02, note.dur * 0.25))
      amp.gain.exponentialRampToValueAtTime(0.0001, end)
      osc.connect(amp)
      amp.connect(context.destination)
      osc.start(start)
      osc.stop(end + 0.03)
    }
  } catch {
    // Audio is cosmetic; never let a synthesis/context error interrupt gameplay.
  }
}

function cardPlay(): void {
  play([
    { freq: 680, sweepTo: 1120, at: 0, dur: 0.09, type: 'triangle', gain: 0.07 },
    { freq: 1440, at: 0.04, dur: 0.07, type: 'sine', gain: 0.04 },
  ])
}

function stealJoker(): void {
  play([
    { freq: 360, sweepTo: 1480, at: 0, dur: 0.18, type: 'sawtooth', gain: 0.045 },
    { freq: 988, at: 0.1, dur: 0.12, type: 'triangle', gain: 0.06 },
    { freq: 1480, at: 0.18, dur: 0.16, type: 'sine', gain: 0.055 },
  ])
}

function tradeCard(): void {
  play([
    { freq: 560, at: 0, dur: 0.055, type: 'square', gain: 0.03 },
    { freq: 820, at: 0.055, dur: 0.08, type: 'triangle', gain: 0.055 },
  ])
}

function turnChange(isMyTurn: boolean): void {
  if (isMyTurn) {
    play([
      { freq: 660, at: 0, dur: 0.11, type: 'triangle', gain: 0.065 },
      { freq: 880, at: 0.09, dur: 0.13, type: 'triangle', gain: 0.06 },
      { freq: 1320, at: 0.18, dur: 0.18, type: 'sine', gain: 0.055 },
    ])
  } else {
    play([
      { freq: 520, at: 0, dur: 0.12, type: 'sine', gain: 0.045 },
      { freq: 392, at: 0.1, dur: 0.16, type: 'sine', gain: 0.04 },
    ])
  }
}

function chatMessage(): void {
  play([
    { freq: 1175, at: 0, dur: 0.07, type: 'sine', gain: 0.045 },
    { freq: 1568, at: 0.05, dur: 0.06, type: 'sine', gain: 0.028 },
  ])
}

function friendNotify(): void {
  play([
    { freq: 784, at: 0, dur: 0.12, type: 'triangle', gain: 0.06 },
    { freq: 988, at: 0.09, dur: 0.12, type: 'triangle', gain: 0.06 },
    { freq: 1319, at: 0.18, dur: 0.2, type: 'sine', gain: 0.06 },
  ])
}

function win(): void {
  play([
    { freq: 523.25, at: 0, dur: 0.14, type: 'triangle', gain: 0.065 },
    { freq: 659.25, at: 0.11, dur: 0.14, type: 'triangle', gain: 0.065 },
    { freq: 783.99, at: 0.22, dur: 0.16, type: 'triangle', gain: 0.065 },
    { freq: 1046.5, at: 0.34, dur: 0.22, type: 'sine', gain: 0.07 },
    { freq: 1318.5, at: 0.46, dur: 0.42, type: 'sine', gain: 0.07 },
  ])
}

function lose(): void {
  play([
    { freq: 392, at: 0, dur: 0.18, type: 'sawtooth', gain: 0.035 },
    { freq: 329.63, at: 0.16, dur: 0.22, type: 'sawtooth', gain: 0.035 },
    { freq: 261.63, at: 0.34, dur: 0.42, type: 'triangle', gain: 0.055 },
  ])
}

function timeoutWarning(): void {
  play([
    { freq: 880, at: 0, dur: 0.07, type: 'square', gain: 0.032 },
    { freq: 880, at: 0.12, dur: 0.07, type: 'square', gain: 0.032 },
  ])
}

export const sfx = {
  cardPlay,
  stealJoker,
  tradeCard,
  turnChange,
  chatMessage,
  friendNotify,
  win,
  lose,
  timeoutWarning,
}
