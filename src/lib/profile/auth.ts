import type { Profile } from '../../types/game'
import { STARTING_CHIPS } from '../game/cards'
import { supabase } from '../network/supabase'
import { validateUsername } from './username'

const GUEST_KEY = 'portau.profile.guest'
const CURRENT_KEY = 'portau.currentUser'
const ACCOUNTS_KEY = 'portau.accounts'

type LocalAccount = {
  id: string
  username: string
  passHash: string
  chips: number
  glyphId: string
  avatarUrl?: string
  // Username salt from pre-id-salt hashes, kept until a successful login migrates the hash.
  legacySalt?: string
}

const emailFor = (username: string) => `${username.trim().toLowerCase()}@portau.local`
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&')
const isUniqueViolation = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23505')

async function cloudUsernameTaken(name: string, excludeId?: string): Promise<boolean> {
  if (!supabase) return false
  let query = supabase
    .from('profiles')
    .select('id,username')
    .ilike('username', escapeLike(name))
  if (excludeId) query = query.neq('id', excludeId)
  const { data, error } = await query.limit(20)
  if (error) throw error
  const lower = name.toLowerCase()
  return ((data ?? []) as { id: string; username: string }[]).some((row) => row.username.toLowerCase() === lower)
}

function guestProfile(username: string): Profile {
  return {
    id: `guest-${username.trim().toLowerCase()}`,
    username: username.trim(),
    chips: STARTING_CHIPS,
    glyphId: 'lotus',
    isGuest: true,
  }
}

function readAccounts(): Record<string, LocalAccount> {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? '{}') as Record<string, LocalAccount>
  } catch {
    return {}
  }
}

function writeAccounts(accounts: Record<string, LocalAccount>): void {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
}

function accountToProfile(account: LocalAccount): Profile {
  return {
    id: account.id,
    username: account.username,
    chips: account.chips,
    glyphId: account.glyphId,
    avatarUrl: account.avatarUrl,
  }
}

// Device-local only; this hash is not cloud security and must never be used as such.
async function hashPassword(salt: string, password: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${password}`))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function localAvatar(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not read the image'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is unavailable')
    const side = Math.min(image.width, image.height)
    context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8)
    if (dataUrl.length > 150 * 1024) throw new Error('Image must be under 150KB after resize')
    return dataUrl
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function loadProfile(): Promise<Profile | null> {
  if (!supabase) {
    const raw = localStorage.getItem(CURRENT_KEY) ?? localStorage.getItem(GUEST_KEY)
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
    email: data.session.user.email ?? undefined,
  }
}

export async function register(username: string, password: string): Promise<Profile> {
  const name = validateUsername(username)
  if (password.length < 6) throw new Error('Password must be at least 6 characters')
  const lower = name.toLowerCase()
  if (!supabase) {
    const accounts = readAccounts()
    if (accounts[lower]) throw new Error('Username already taken')
    const id = `local-${lower}`
    const account: LocalAccount = {
      id,
      username: name,
      passHash: await hashPassword(id, password),
      chips: STARTING_CHIPS,
      glyphId: 'lotus',
    }
    accounts[lower] = account
    writeAccounts(accounts)
    const profile = accountToProfile(account)
    await saveProfile(profile)
    return profile
  }
  if (await cloudUsernameTaken(name)) throw new Error('Username already taken')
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
    const lower = name.toLowerCase()
    const accounts = readAccounts()
    let account = accounts[lower]
    if (!account) throw new Error('Incorrect username or password')
    const salted = await hashPassword(account.id, password)
    if (account.passHash !== salted) {
      const legacySalt = account.legacySalt ?? account.username.toLowerCase()
      if (account.passHash !== (await hashPassword(legacySalt, password))) {
        throw new Error('Incorrect username or password')
      }
      // Transparently move legacy username-salted hashes to the immutable account id salt.
      account = { ...account, passHash: salted }
      delete account.legacySalt
      accounts[lower] = account
      writeAccounts(accounts)
    }
    const profile = accountToProfile(account)
    localStorage.setItem(CURRENT_KEY, JSON.stringify(profile))
    localStorage.removeItem(GUEST_KEY)
    return profile
  }
  const { error } = await supabase.auth.signInWithPassword({ email: emailFor(name), password })
  if (error) throw error
  const profile = await loadProfile()
  if (!profile) throw new Error('Profile not found for this account')
  return profile
}

export async function updateUsername(profile: Profile, newUsername: string): Promise<Profile> {
  const name = validateUsername(newUsername)
  if (supabase && !profile.isGuest) {
    if (await cloudUsernameTaken(name, profile.id)) throw new Error('Username already taken')
    const { error } = await supabase
      .from('profiles')
      .update({ username: name, updated_at: new Date().toISOString() })
      .eq('id', profile.id)
    if (isUniqueViolation(error)) throw new Error('Username already taken')
    if (error) throw error
    return { ...profile, username: name }
  }
  const accounts = readAccounts()
  const lower = name.toLowerCase()
  if (accounts[lower] && accounts[lower].id !== profile.id) throw new Error('Username already taken')
  if (profile.isGuest) {
    const next = { ...profile, username: name }
    await saveProfile(next)
    return next
  }
  const entry = Object.entries(accounts).find(([, account]) => account.id === profile.id)
  if (!entry) throw new Error('Account not found')
  const [oldKey, account] = entry
  delete accounts[oldKey]
  accounts[lower] = {
    ...account,
    username: name,
    legacySalt: account.legacySalt ?? account.username.toLowerCase(),
  }
  writeAccounts(accounts)
  const next = { ...profile, username: name }
  await saveProfile(next)
  return next
}

export async function changePassword(profile: Profile, currentPassword: string, newPassword: string): Promise<void> {
  if (newPassword.length < 6) throw new Error('New password must be at least 6 characters')
  if (profile.isGuest) throw new Error('Create an account to manage a password')
  if (supabase) {
    const { error: authError } = await supabase.auth.signInWithPassword({ email: emailFor(profile.username), password: currentPassword })
    if (authError) throw new Error('Current password is incorrect')
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) throw error
    return
  }
  const accounts = readAccounts()
  const entry = Object.entries(accounts).find(([, account]) => account.id === profile.id)
  if (!entry) throw new Error('Account not found')
  const [key, account] = entry
  const salted = await hashPassword(account.id, currentPassword)
  const legacySalt = account.legacySalt ?? account.username.toLowerCase()
  const valid = account.passHash === salted || account.passHash === (await hashPassword(legacySalt, currentPassword))
  if (!valid) throw new Error('Current password is incorrect')
  const updated: LocalAccount = { ...account, passHash: await hashPassword(account.id, newPassword) }
  delete updated.legacySalt
  accounts[key] = updated
  writeAccounts(accounts)
}

// TODO(email/OTP): enable once email delivery is configured in Supabase Auth.
// await supabase.auth.updateUser({ email })
// await supabase.auth.signInWithOtp({ email })
// await supabase.auth.verifyOtp({ email, token, type: 'email' })
// await supabase.auth.resetPasswordForEmail(email)

export async function continueAsGuest(username: string): Promise<Profile> {
  const name = validateUsername(username.trim() || 'TENNO')
  if (readAccounts()[name.toLowerCase()]) throw new Error('Username already taken')
  const profile = guestProfile(name)
  await saveProfile(profile)
  return profile
}

export async function logout(): Promise<void> {
  if (supabase) await supabase.auth.signOut()
  localStorage.removeItem(CURRENT_KEY)
  localStorage.removeItem(GUEST_KEY)
}

export async function saveProfile(profile: Profile): Promise<Profile> {
  if (!supabase || profile.isGuest) {
    localStorage.setItem(profile.isGuest ? GUEST_KEY : CURRENT_KEY, JSON.stringify(profile))
    if (!supabase && !profile.isGuest) {
      const accounts = readAccounts()
      const lower = profile.username.toLowerCase()
      const account = Object.values(accounts).find((item) => item.id === profile.id || item.username.toLowerCase() === lower)
      if (account) {
        delete accounts[account.username.toLowerCase()]
        accounts[lower] = {
          ...account,
          username: profile.username,
          chips: profile.chips,
          glyphId: profile.glyphId,
          avatarUrl: profile.avatarUrl,
        }
        writeAccounts(accounts)
      }
    }
    return profile
  }
  const { error } = await supabase
    .from('profiles')
    .upsert({
      id: profile.id,
      username: profile.username,
      chips: profile.chips,
      glyph_id: profile.glyphId,
      avatar_url: profile.avatarUrl ?? null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' })
  if (isUniqueViolation(error)) throw new Error('Username already taken')
  if (error) throw error
  return profile
}

export async function uploadAvatar(profile: Profile, file: File): Promise<Profile> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a PNG, JPEG, or WebP image')
  if (file.size > 2_000_000) throw new Error('Image must be 2MB or less')
  if (!supabase || profile.isGuest) {
    const next = { ...profile, avatarUrl: await localAvatar(file) }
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
