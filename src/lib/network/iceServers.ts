export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

export function parseIceServers(raw: unknown): RTCIceServer[] {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_ICE_SERVERS
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_ICE_SERVERS
    const servers: RTCIceServer[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const { urls, username, credential } = item as Record<string, unknown>
      let validUrls: string | string[] | null = null
      if (isNonEmptyString(urls)) validUrls = urls
      else if (Array.isArray(urls) && urls.length > 0 && urls.every(isNonEmptyString)) validUrls = urls
      if (!validUrls) continue
      const server: RTCIceServer = { urls: validUrls }
      if (isNonEmptyString(username)) server.username = username
      if (isNonEmptyString(credential)) server.credential = credential
      servers.push(server)
    }
    return servers.length ? servers : DEFAULT_ICE_SERVERS
  } catch {
    return DEFAULT_ICE_SERVERS
  }
}
