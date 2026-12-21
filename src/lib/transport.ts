import { supabaseEnabled } from './supabase'

const override = typeof localStorage === 'undefined' ? null : localStorage.getItem('portau.transport')
// Env vars are the hard switch; `p2p` can override them, `cloud` is the default when env exists.
export const cloudMode = supabaseEnabled && override !== 'p2p'
export const transportMode = cloudMode ? 'cloud' : 'p2p'
export const transportLabel = cloudMode ? 'CLOUD ONLINE' : 'P2P / LOCAL MODE'
