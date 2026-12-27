# Portau Web — Project Overview

## What this project is

**Portau Web** is a browser-based, 2–4 player card game inspired by the *Portau* minigame in Warframe. It is an unofficial, fan-made web app built as a static React single-page application: no game server is required to play against bots, and online play works either through Supabase (Cloud mode) or peer-to-peer WebRTC via PeerJS (P2P mode).

Players build a 13-rank board (`A` through `K`) from a 56-card deck (4 suits × 13 ranks + 4 Jokers), scoring points by placing cards between existing cards. Free-for-all rooms support 2P Duels, 3P Triads, and 4P Squads, with spectators who can watch read-only and join lightweight lobby/table chat. Matches can be staked with in-game chips, which persist to the player's profile and can be spent or earned in the in-app Tau Market.

> Unofficial fan project; not affiliated with, endorsed by, or associated with Digital Extremes Ltd. or Warframe. All visuals are original geometric/SVG UI with no official logos or copyrighted assets.

## Tech stack

| Layer | Choice |
| --- | --- |
| UI | React 18, TypeScript, Tailwind CSS v4, Framer Motion |
| Build | Vite 6 (`npm run dev`, `npm run build`, `npm run preview`, `npm run typecheck`) |
| Cloud backend | Supabase (Postgres rooms/matchmaking, Auth, Storage, Realtime) — optional |
| Online P2P | PeerJS / WebRTC data channels — zero-config fallback |
| Local persistence | `localStorage` for profiles, settings, and game mode |

The app automatically selects **Cloud mode** when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set (unless `portau.transport=p2p` overrides), and **P2P / Local mode** otherwise. `dist/` is a pure static bundle deployable to Vercel, Cloudflare Pages, or Netlify without environment variables.

## Directory structure

```text
portau-web/
├── docs/
│   └── PROJECT.md              # This file: what the project is and how it is organized
├── supabase/
│   └── migrations/
│       ├── 001_rooms.sql       # rooms table + RLS
│       └── 002_accounts_matchmaking.sql  # profiles, matchmaking_queue, avatars bucket
├── index.html                  # Vite entry, Google Fonts (Chakra Petch, Cinzel, Rajdhani)
├── .env.local.example          # Supabase env var template (only committed env file)
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── app/
    │   ├── main.tsx            # React root; mounts RotateGate + App; imports styles
    │   └── App.tsx             # Top-level session/room/profile state, transport wiring,
    │                           # auto-login gate, chip settlement, bot turns, screen router
    ├── features/               # Screen-level containers (own their state and side effects)
    │   ├── lobby/
    │   │   └── Lobby.tsx       # Mode select, 2P/3P/4P custom rooms, quick match, wager flow, waiting room + chat
    │   └── table/
    │       └── GameTable.tsx   # Board, hand, drag/drop, 2–4P HUD, spectator view, roster/chat drawers, modals
    ├── components/
    │   ├── ui/                 # Reusable, domain-agnostic visual building blocks
    │   │   ├── AvatarFrame.tsx         # SVG avatar frame + 8 glyph definitions
    │   │   ├── AvatarGlyphPicker.tsx   # Glyph selection + avatar upload control
    │   │   ├── Card.tsx                # Card face/back, untradable underline, pointer ghost source
    │   │   ├── ChatPanel.tsx           # useRoomChat hook + lobby/table chat UI (140 chars, 1 msg/sec, 40 cap)
    │   │   ├── DiamondSlot.tsx         # 13 rank slots with drop targeting
    │   │   ├── FullscreenButton.tsx    # Fullscreen + landscape orientation lock
    │   │   ├── RotateGate.tsx          # Portrait-phone rotate prompt
    │   │   ├── SuitIcon.tsx            # Suit SVG glyphs
    │   │   └── TableEnvironment.tsx    # Decorative SVG arena backdrop
    │   └── modals/             # Overlay dialogs (one concern per file)
    │       ├── AdPlaceholderModal.tsx  # Simulated rewarded ad
    │       ├── AuthModal.tsx           # Sign in / register / guest / profile auth
    │       ├── ChipStoreModal.tsx      # Tau Market (chip packs + rewarded ad)
    │       ├── SettingsModal.tsx       # How to play, rules, profile, session, controls
    │       └── StakeModal.tsx          # Pre-match wager picker
    ├── lib/                    # Pure logic and side-effect adapters, no React
    │   ├── game/
    │   │   └── cards.ts        # Deck, scoring, legal moves, bot AI, bet clamping/reconciliation,
    │   │                       # 2–4P room creation/actions, settlement, spectator redaction (toRoomView)
    │   ├── profile/
    │   │   └── auth.ts         # Cloud Auth + local account registry, profiles, chips, avatar upload
    │   └── network/
    │       ├── supabase.ts     # Supabase client, room CRUD, Realtime subscriptions, Broadcast chat
    │       ├── p2p.ts          # PeerJS host/join, quick-match peer IDs, state fan-out, chat relay, spectators
    │       └── transport.ts    # cloudMode / transportLabel switch
    ├── types/
    │   └── game.ts             # Shared domain contracts: Card, RoomState, RoomView, GameAction, ...
    └── styles/
        └── index.css           # Tailwind import, design tokens, layout and component styles
```

### Dependency direction

`app` → `features` + `components` + `lib` + `types`; `features` → `components` + `lib` + `types`; `components` → `lib` + `types`; `lib` → `types`. `lib` never imports React or components. Files use relative imports so the build needs no extra path-alias configuration.

## Architecture and state flow

1. **Authoritative room state** (`RoomState` in `src/types/game.ts`) contains `playerCount` (2–4), a dynamic `players` array with each seated player's full hand/chips, `spectators`, the 13-slot board, deck, `scores`, `draws` (per-seat single trades remaining this turn), `drawnThisTurn`, `turn`, `winner`/`winningSeats`, stake (`bet`), `chipsSettled`, `rematchVotes`, and an optional capped `chat` (last 40 messages).
2. **Actions** (`GameAction`) are the only way state changes: `join`, `joinP2P`, `joinSpectator`, `leaveSpectator`, `play`, `trade`, `tradeAll`, `pass`, `addChips`, `rematch`, `rematchVote`. `applyAction` in `src/lib/game/cards.ts` is the single pure reducer used by local play, bot play, Cloud persistence, and P2P peer sync. Turn order rotates `(seat + 1) % playerCount` and resets the next seat's 4 trades and fresh-card list.
3. **Transport abstraction** (`GameTransport`): `App.tsx` holds the current `RoomState` and dispatches through either `supabase.ts` (revision-guarded `saveRoom` + Realtime subscription) or `p2p.ts` (host broadcasts authoritative state and relays chat, joiners/spectators send actions and chat to the host, and spectators may only leave). Chat travels over the P2P relay or Supabase Realtime Broadcast (`portau-chat-<code>`) and never writes a database row per message.
4. **View redaction**: `toRoomView` produces the viewer-specific `RoomView`. In `blind_hand` mode, all other seats' cards (and every seat's cards for a spectator) are replaced with opaque `HiddenCard` objects (`id` only) before reaching React, so rank, suit, and Joker status never enter the DOM. Standard mode leaves all hands face-up.
5. **Bot play**: local matches and host-driven online rooms with bots use `botAction` from `src/lib/game/cards.ts`, driven by a 900ms timer in `App.tsx` that fires only when the current turn belongs to a bot.
6. **Chip settlement**: when all 13 slots fill or the deck runs out after `play`/`trade`/`tradeAll`, the unique highest score wins and every loser pays the stake into the pot exactly once (`chipsSettled`); ties (`winner === null`) return stakes. Profile chips are then persisted for every seat.

### Local storage keys

| Key | Purpose |
| --- | --- |
| `portau.currentUser`, `portau.accounts`, `portau.profile.guest` | Local/guest accounts and chip balances |
| `portau.gamemode` | Last selected `standard` / `blind_hand` mode |
| `portau.dragOnly` | `DRAG AND DROP ONLY` setting (default OFF) |
| `portau.transport` | Optional `p2p` override of Cloud env vars |

## Gameplay summary

- 56-card deck; each of the 2–4 players starts with 4 cards, and one random non-Joker opens the board.
- Normal cards go only to their matching rank slot; Jokers fit any empty slot. Score 2 outside two cards, 4 across uneven gaps, 7 when centred; Ace and King can only score 2.
- Playing a matching real card onto a Joker slot steals that Joker into your hand for 0 points and ends the turn.
- **Trade 1 Card**: drag a card to the bottom-right discard plaque for 1 point (up to 4 trades per turn; freshly drawn cards cannot be traded again that turn).
- **Trade All & End Turn**: available only with no playable cards; costs 0 points, redraws 4, ends turn.
- Clicking a card auto-plays it when `DRAG AND DROP ONLY` is OFF; when ON, cards can only be played or traded by pointer drag. Drag always works in either mode.
- Match ends when all 13 slots are filled or the deck is exhausted (after `play`, `trade`, or `tradeAll`); highest score wins and ties return stakes. Rematch keeps the room, `playerCount`, mode, stake, identities, and spectators.
- **Spectators & chat**: a player who joins a full or in-progress room (or chooses **JOIN AS SPECTATOR**) watches read-only with every hand masked in Blind Hand and all hands visible in Standard. Lobby chat lives in the waiting room; in-match chat is a collapsible drawer with an unread badge. Messages are capped at 140 characters, rate-limited to one per second, and kept to the last 40.

Full rules, lobby/stake behavior, and setup instructions are in [README.md](../README.md).

## Development conventions

- Keep `applyAction` as the single source of truth for game rules; UI components should dispatch actions rather than mutate state.
- Pure game logic belongs in `src/lib/game/`; transport adapters in `src/lib/network/`; profile/auth in `src/lib/profile/`.
- Shared component primitives go in `src/components/ui/` and overlays in `src/components/modals/`.
- Validate with `npm run typecheck && npm run build` after any change (TypeScript `strict` is on).
- Never commit `.env.local` or real credentials. Demo RLS policies in `supabase/migrations/` are open and must be tightened before public competitive deployment; blind-hand redaction is client-side prototype masking and should move to a Supabase RPC/Edge Function for production.

### Known extension points

- `src/components/modals/ChipStoreModal.tsx`: `// TODO: Integrate Stripe / Warframe-style payment provider`
- `src/components/modals/AdPlaceholderModal.tsx`: `// TODO: Replace with Ezoic Game SDK rewardedBreak()`
