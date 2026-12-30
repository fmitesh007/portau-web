import type { PeerOptions } from 'peerjs'
import { supabaseEnabled } from './network/supabase'

// Cloud auth (profiles, chips, friends, invites, store) stays on Supabase even in experimental P2P.
export const isCloudAuthEnabled = supabaseEnabled

const EXPERIMENTAL_P2P_KEY = 'portau.experimentalP2p'
export const EXPERIMENTAL_NAT_ERROR =
  'P2P connection failed (NAT/firewall). Turn off Experimental P2P in Settings to use Cloud Realtime, or try another network/hotspot.'
export const CLOUD_STAKE_ROOM_ERROR = 'This room uses Cloud stake; turn off Experimental P2P to join.'

export function isExperimentalP2pEnabled(): boolean {
  return typeof localStorage !== 'undefined' && localStorage.getItem(EXPERIMENTAL_P2P_KEY) === 'true'
}

export function setExperimentalP2pEnabled(value: boolean): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(EXPERIMENTAL_P2P_KEY, String(value))
}

export const isExperimentalP2pActive = (): boolean => isCloudAuthEnabled && isExperimentalP2pEnabled()

export function useP2PForGameplay(): boolean {
  return !supabaseEnabled || (supabaseEnabled && isExperimentalP2pEnabled())
}

export function gameplayTransport(): 'cloud' | 'p2p' {
  return useP2PForGameplay() ? 'p2p' : 'cloud'
}

export function transportLabel(): string {
  if (!isCloudAuthEnabled) return 'P2P / LOCAL MODE'
  return gameplayTransport() === 'p2p' ? 'EXPERIMENTAL P2P' : 'CLOUD ONLINE'
}

const isIceServer = (value: unknown): value is RTCIceServer => {
  if (!value || typeof value !== 'object') return false
  const urls = (value as { urls?: unknown }).urls
  if (typeof urls === 'string') return urls.trim().length > 0
  return Array.isArray(urls) && urls.length > 0 && urls.every((url) => typeof url === 'string' && url.trim().length > 0)
}

export function getPeerOptions(): PeerOptions {
  let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
  const raw = import.meta.env.VITE_ICE_SERVERS as string | undefined
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed.filter(isIceServer)
        if (valid.length > 0) iceServers = valid
        else console.warn('[p2p] VITE_ICE_SERVERS had no valid servers; using default STUN')
      } else {
        console.warn('[p2p] VITE_ICE_SERVERS was not a non-empty array; using default STUN')
      }
    } catch (err) {
      console.warn('[p2p] Failed to parse VITE_ICE_SERVERS JSON; using default STUN', err)
    }
  }

  const config: RTCConfiguration = { iceServers }

  // Optional test switch: set VITE_ICE_TRANSPORT_POLICY=relay to force TURN relay
  const policy = (import.meta.env.VITE_ICE_TRANSPORT_POLICY as string | undefined)?.trim()
  if (policy === 'relay' || policy === 'all') {
    config.iceTransportPolicy = policy
  }

  // Safe log (never log usernames/credentials)
  console.info(`[p2p] ICE configured: ${iceServers.length} server(s), policy=${config.iceTransportPolicy ?? 'all'}`)

  return { config }
}
