import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatMessage, GameTransport, PlayerRole, Seat } from '../../types/game'
import { MAX_CHAT_MESSAGES } from '../../lib/game/cards'
import { sendChat as sendCloudChat, subscribeChat as subscribeCloudChat } from '../../lib/network/supabase'
import { isCloudAuthEnabled } from '../../lib/transport'
import { AvatarFrame } from './AvatarFrame'

type Sender = Pick<ChatMessage, 'senderId' | 'name' | 'glyphId' | 'role' | 'seat'>

// Primary transport is P2P host relay or Supabase Broadcast; no DB writes per message.
export function useRoomChat(code: string | null, transport?: GameTransport, initial: ChatMessage[] = []) {
  const [messages, setMessages] = useState<ChatMessage[]>(initial)
  const lastSent = useRef(0)

  useEffect(() => {
    setMessages(initial)
    if (!code) return
    const push = (msg: ChatMessage) => {
      if (!msg?.id || typeof msg.text !== 'string') return
      setMessages((prev) => prev.some((item) => item.id === msg.id) ? prev : [...prev, msg].slice(-MAX_CHAT_MESSAGES))
    }
    const offTransport = transport?.onChat?.(push)
    const offCloud = !transport && isCloudAuthEnabled ? subscribeCloudChat(code, push) : null
    return () => { offTransport?.(); offCloud?.() }
  }, [code, transport])

  const send = useCallback((text: string, sender: Sender): boolean => {
    const clean = text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)
    const now = Date.now()
    if (!clean || !code || now - lastSent.current < 1000) return false
    lastSent.current = now
    const msg: ChatMessage = {
      ...sender,
      id: `${now}-${Math.random().toString(36).slice(2)}`,
      text: clean,
      ts: now,
    }
    setMessages((prev) => [...prev, msg].slice(-MAX_CHAT_MESSAGES))
    if (transport?.sendChat) transport.sendChat(msg)
    else if (isCloudAuthEnabled) sendCloudChat(code, msg)
    return true
  }, [code, transport])

  return { messages, send }
}

type Props = {
  messages: ChatMessage[]
  onSend: (text: string) => void
  name: string
  glyphId?: string
  role: PlayerRole
  seat?: Seat | null
  className?: string
}

const sanitize = (text: string) => text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)
const timeOf = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function ChatPanel({ messages, onSend, name, glyphId, role, seat, className = '' }: Props) {
  const [draft, setDraft] = useState('')
  const [cooldown, setCooldown] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const lastSent = useRef(0)

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [messages.length])

  const submit = () => {
    const text = sanitize(draft)
    const now = Date.now()
    if (!text || cooldown || now - lastSent.current < 1000) return
    lastSent.current = now
    setCooldown(true)
    window.setTimeout(() => setCooldown(false), 1000)
    setDraft('')
    onSend(text)
  }

  return (
    <div className={`chat-panel ${className}`}>
      <div className="chat-head">
        <span>COMMS</span>
        <span className="chat-head-meta">{name}{role === 'spectator' ? ' · SPECTATOR' : ''}</span>
      </div>
      <div className="chat-list" ref={listRef} aria-live="polite">
        {messages.length === 0 && <p className="chat-empty">NO TRANSMISSIONS</p>}
        {messages.map((msg) => (
          <div key={msg.id} className={`chat-line ${msg.role === 'spectator' ? 'is-spectator' : ''}`}>
            {msg.glyphId && <AvatarFrame variant={msg.role === 'spectator' ? 'silver' : 'cyan'} className="chat-avatar" glyphId={msg.glyphId} />}
            <div className="min-w-0 flex-1">
              <span className="chat-name">{msg.name}</span>
              <span className="chat-tag">{msg.role === 'spectator' ? 'SPECTATOR' : `P${(msg.seat ?? 0) + 1}`}</span>
              <span className="chat-time">{timeOf(msg.ts)}</span>
              <p className="chat-text">{msg.text}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="chat-compose">
        <input
          className="chat-input"
          value={draft}
          maxLength={140}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') submit() }}
          placeholder="TRANSMIT (140 MAX)"
          aria-label="Chat message"
        />
        <button className="chat-send" disabled={!sanitize(draft) || cooldown} onClick={submit}>SEND</button>
      </div>
    </div>
  )
}
