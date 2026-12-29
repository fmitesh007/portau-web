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
