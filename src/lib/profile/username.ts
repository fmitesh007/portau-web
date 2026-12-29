// Instagram-style handle rules: 1–30 chars, letters/numbers/underscore/period, no edge or repeated periods.
export const USERNAME_HINT = '1–30 characters · letters, numbers, periods and underscores'

export function usernameError(value: string): string | null {
  const name = value.trim()
  if (!name) return 'Enter a username'
  if (name.length > 30) return 'Username must be 30 characters or less'
  if (!/^[A-Za-z0-9._]+$/.test(name)) return 'Username can only contain letters, numbers, periods and underscores'
  if (name.startsWith('.') || name.endsWith('.')) return 'Username cannot start or end with a period'
  if (name.includes('..')) return 'Username cannot contain consecutive periods'
  return null
}

export function validateUsername(value: string): string {
  const name = value.trim()
  const error = usernameError(name)
  if (error) throw new Error(error)
  return name
}
