import type { Profile } from '../types/game'
import { STARTING_CHIPS } from './cards'
import { supabase } from './supabase'

const GUEST_KEY = 'portau.profile.guest'

const emailFor = (username: string) => `${username.trim().toLowerCase()}@portau.local`

function guestProfile(username: string): Profile {
  return {
    id: `guest-${username.trim().toLowerCase()}`,
    username: username.trim(),
    chips: STARTING_CHIPS,
    glyphId: 'lotus',
    isGuest: true,
  }
}

export async function loadProfile(): Promise<Profile | null> {
  if (!supabase) {
    const raw = localStorage.getItem(GUEST_KEY)
    return raw ? (JSON.parse(raw) as Profile) : null
  }
  const { data } = await supabase.auth.getSession()
  if (!data.session?.user) {
    const raw = localStorage.getItem(GUEST_KEY)
    return raw ? (JSON.parse(raw) as Profile) : null
  }
  const { data: row, error } = await supabase
    .from('profiles')
    .select('username,chips,glyph_id,avatar_url')
    .eq('id', data.session.user.id)
    .maybeSingle()
  if (error || !row) return null
  return {
    id: data.session.user.id,
    username: row.username,
    chips: row.chips ?? STARTING_CHIPS,
    glyphId: row.glyph_id ?? 'lotus',
    avatarUrl: row.avatar_url ?? undefined,
  }
}

export async function register(username: string, password: string): Promise<Profile> {
  const name = username.trim()
  if (!name) throw new Error('Enter a username')
  if (password.length < 6) throw new Error('Password must be at least 6 characters')
  if (!supabase) {
    const profile = guestProfile(name)
    await saveProfile(profile)
    return profile
  }
  const { data, error } = await supabase.auth.signUp({ email: emailFor(name), password })
  if (error) throw error
  if (!data.user) throw new Error('Could not create the account')
  if (!data.session) throw new Error('Confirm the account email before signing in')
  const profile: Profile = { id: data.user.id, username: name, chips: STARTING_CHIPS, glyphId: 'lotus' }
  await saveProfile(profile)
  return profile
}

export async function login(username: string, password: string): Promise<Profile> {
  const name = username.trim()
  if (!name || !password) throw new Error('Enter a username and password')
  if (!supabase) {
    const profile = guestProfile(name)
    await saveProfile(profile)
    return profile
  }
  const { error } = await supabase.auth.signInWithPassword({ email: emailFor(name), password })
  if (error) throw error
  const profile = await loadProfile()
  if (!profile) throw new Error('Profile not found for this account')
  return profile
}

export async function continueAsGuest(username: string): Promise<Profile> {
  const profile = guestProfile(username.trim() || 'TENNO')
  await saveProfile(profile)
  return profile
}

export async function logout(): Promise<void> {
  if (supabase) await supabase.auth.signOut()
  localStorage.removeItem(GUEST_KEY)
}

export async function saveProfile(profile: Profile): Promise<Profile> {
  if (!supabase || profile.isGuest) {
    localStorage.setItem(GUEST_KEY, JSON.stringify(profile))
    return profile
  }
  const { error } = await supabase
    .from('profiles')
    .update({
      username: profile.username,
      chips: profile.chips,
      glyph_id: profile.glyphId,
      avatar_url: profile.avatarUrl ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', profile.id)
  if (error) throw error
  return profile
}

export async function uploadAvatar(profile: Profile, file: File): Promise<Profile> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a PNG, JPEG, or WebP image')
  if (file.size > 2_000_000) throw new Error('Image must be 2MB or less')
  if (!supabase || profile.isGuest) {
    // Guest fallback keeps the image as a local data URL; no server upload.
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('Could not read the image'))
      reader.readAsDataURL(file)
    })
    const next = { ...profile, avatarUrl: dataUrl }
    await saveProfile(next)
    return next
  }
  const extension = file.name.split('.').pop()?.toLowerCase() || 'png'
  const path = `${profile.id}/avatar.${extension}`
  const { error } = await supabase.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type })
  if (error) throw error
  const { data } = supabase.storage.from('avatars').getPublicUrl(path)
  const next = { ...profile, avatarUrl: data.publicUrl }
  await saveProfile(next)
  return next
}
