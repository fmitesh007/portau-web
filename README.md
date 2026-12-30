# Portau Web

Browser-based 2–4 player Warframe-inspired card game. React 18 + Vite + TypeScript + Tailwind v4 + Framer Motion.

For the project overview, architecture, and directory layout, see [docs/PROJECT.md](docs/PROJECT.md).

It runs in two automatic modes:

- **Cloud (Supabase)** when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are present.
- **P2P / Local (zero setup)** when those env vars are absent. No env errors, no backend required.

## Option A — Zero-setup deploy (P2P / Local)

```bash
npm install
npm run dev
```

Build/deploy as a static site (`dist/`) to Vercel, Cloudflare Pages, or Netlify with **no env vars**. Vite produces a pure static bundle.

- Works out of the box: local bot matches, local accounts, and PeerJS WebRTC online rooms.
- Accounts/chips are stored per browser in `localStorage` (`portau.currentUser`, `portau.accounts`, `portau.profile.guest`). The local password hash is device-local only, not cloud security.
- PeerJS WebRTC works best on the same network or simple NATs; strict/corporate NATs may need a TURN server for P2P connections to succeed. Optionally set `VITE_ICE_SERVERS` to a JSON array of `RTCIceServer` objects (for example `[{"urls":"stun:stun.l.google.com:19302"}]`, or a Metered TURN entry); when unset or invalid, it falls back to `stun:stun.l.google.com:19302`. Set `VITE_ICE_TRANSPORT_POLICY=relay` to force TURN relay for testing (credentials are never logged).
- 0-bet Custom Lobby uses per-room PeerJS peer IDs (`portau-room-CODE`) with STUN/TURN; the host is authoritative, broadcasts state/chat/ping/ready/kick, and admits spectators even when every other seat is a bot. Zero-setup Quick Match uses the shared `portau-qm-<mode>` peer ID because there is no Supabase pairing backend. Staked online matches require Cloud mode.

## Option B — Cloud mode (Supabase)

1. Copy `.env.local.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Optionally set `VITE_ICE_SERVERS` (JSON array of `RTCIceServer` objects, e.g. `[{"urls":"turn:global.relay.metered.ca:80","username":"USER","credential":"PASS"}]`) for TURN; invalid or missing values fall back to Google STUN.
2. Run `supabase/migrations/001_rooms.sql` and `supabase/migrations/002_accounts_matchmaking.sql` in the Supabase SQL Editor.
3. In Supabase Auth, disable **Confirm email** (Cloud accounts sign up with a synthetic `${username.toLowerCase()}@portau.local` email).
4. In Supabase Storage, confirm the public `avatars` bucket created by migration 002.
5. Use **Custom Lobby → CREATE ROOM / JOIN ROOM** with a 4-letter code, or **ONLINE QUICK MATCH**.

Never commit `.env.local`, `.env`, or real keys. `.env.local.example` is the only committed env file.

## Accounts

- The Lobby header shows a clickable profile pill (avatar, username, `◇ {chips} CHIPS`) when signed in; signed out it shows **SIGN IN / REGISTER**. The pill opens the **Profile** panel (`ProfileModal`) for avatar/glyph, username, password, **ADD CHIPS / STORE** (opens Tau Market), and **SIGN OUT**. Cloud mode uses Supabase Auth + `profiles`; P2P/Local mode stores registered accounts in browser-local storage.
- Profiles store `username`, `chips` (default 100,000), `glyph_id`, and `avatar_url`; chips persist on every profile save.
- Local password hashes are salted with the immutable account id, so changing your username never breaks login; legacy username-salted hashes are transparently migrated on the next successful login. Username and password changes are also available in Cloud mode.
- Guest sessions work offline via `localStorage`. Select one of 8 glyphs under **PROFILE → AVATAR / GLYPH**. Guest profiles show a chips-saved-on-this-device hint and a **CREATE ACCOUNT / SIGN IN** bridge. Email, OTP login, and password reset are disabled placeholders (coming soon).
- Avatar uploads work in both modes: Cloud uploads to the public `avatars` bucket; Local mode resizes to a 128x128 JPEG data URL (max 150KB after resize) and saves it to the local profile.
- **REMOVE UPLOAD** restores the selected glyph.

## Lobby

Three modes:

1. **PLAY VS CEPHALON HONRA** — instant local 2P match.
2. **CUSTOM LOBBY** — **CREATE ROOM** or **JOIN ROOM** with a 4-letter code. Create rooms for **2P DUEL**, **3P TRIAD**, or **4P SQUAD**. Join failures throw exactly `Room not found or already started`; revision conflicts throw exactly `Room changed while joining. Try again.` The waiting room shows the code + **COPY**, the mode and stake badges, `PLAYERS (N/playerCount)` with empty seats, `SPECTATORS (M)`, **LEAVE ROOM** (or **LEAVE SPECTATE**), and always-visible **COMMS** chat. The host can **START WITH BOTS** (fills every open seat with `CEPHALON HONRA` bots) or **START MATCH** (needs at least two named seats and trims empty ones). Joining a full, already-playing, or finished room, or pressing **JOIN AS SPECTATOR**, enters as a spectator; joining a joined 2P room starts the match immediately. When the host starts a match (or when a room is already playing/finished), waiting spectators transition automatically into the live table.
3. **ONLINE QUICK MATCH** — **FIND ONLINE MATCH** shows `SEARCHING FOR OPPONENT...`, an elapsed timer, and an animated radar. **CANCEL SEARCH** cleans up; after 15s, `NO PLAYERS FOUND — PLAY VS CEPHALON HONRA` starts a local match. Quick match is always 2P. In Cloud mode (including Experimental P2P), discovery and pairing always run through Supabase public waiting rooms and matchmaking queue, assigning each pair a unique 4-letter room code; hosts list their room and pair with the lower-code peer. Only after the room is paired as `playing` does the host open `portau-room-<code>` and the joiner connect to it. For `bet === 0`, direct P2P/TURN gameplay is attempted first for ~5s and falls back to Supabase Realtime if WebRTC cannot connect; staked matches stay Cloud Realtime only. The in-match indicator shows `P2P DIRECT`, `CLOUD FALLBACK`, or `CLOUD ONLINE`. Without Supabase configured, zero-setup P2P mode keeps the shared-ID `portau-qm-<mode>` fallback for local/LAN play.

The selected game mode persists in `localStorage` under `portau.gamemode` and carries into custom and online rooms. Narrow portrait phones are asked to rotate; landscape phones use the same desktop layout as larger screens.

### Stakes

Starting a bot match, creating a custom room, or quick match first opens the **MATCH WAGER** modal. Pick **CASUAL (0)**, **500**, **1,000**, **5,000**, **10,000**, or a custom number, then **CANCEL** or **CONFIRM & CONTINUE** (labelled `START MATCH`, `CREATE ROOM`, or `SEARCH MATCH`). Values above your balance clamp to `MAX: ◇ {chips}` and unaffordable presets are disabled. Joining an existing custom room skips the modal and keeps that room's stake. `clampBet(bet, chips)` and `reconcileBetMulti(seats, preferredBet)` clamp stakes to an integer ≥ 0 no higher than the smallest chip stack among seated players; zero-setup 2P P2P quick match uses `reconcileBet`, which picks one preference at random when they disagree and then clamps. Staked online rooms and staked Quick Match are Cloud Realtime only, never host-authoritative P2P. Room joins are revision-guarded, and bot seats created by host setup are funded with at least `max(100,000, stake)` chips. The waiting room and searching radar show `STAKE: ◇ X`.

## Game modes

- **Standard (Official Portau)**: all hands are visible face-up to players and spectators.
- **Blind Hand**: you see your own hand, while other players' hands render as face-down Orokin card backs. Opponent card objects are redacted to opaque IDs before render, so ranks, suits, and joker status never enter the DOM. Spectators in Blind Hand see every seat's hand masked. Played cards and stolen Jokers reveal on the board. The host selects the mode in the Lobby; it persists in `rooms.state.gameMode` and survives rematches.

## Spectators and chat

- Spectators receive a read-only table with the same bright rails, conduits, slots, and cards as players (no dimming overlay): no drag/drop, trade, `PASS TURN`, `TRADE ALL & END TURN`, rematch, or chip controls. The compact top-left summary pill shows the `4P SQUAD FFA` / `3P TRIAD` badge (3P/4P) plus `SPECTATING · ROOM {code}`; a subtle `SPECTATOR VIEW · READ ONLY` badge sits bottom-center; **LEAVE SPECTATE** is in the top-right controls. Spectator hands split around the table: 2P = P1 top / P2 bottom, 3P = P1–P2 top / P3 bottom, 4P = P1–P2 top / P3–P4 bottom, with face-up cards in Standard and masked Warframe backs in Blind Hand. P2P rejects any action from a spectator connection except `leaveSpectator`. The `4P SQUAD FFA` / `3P TRIAD` badge stays visible to players and spectators.
- The table HUD reads clearly in 2P, 3P, and 4P: the local `YOU · {name}` HUD (avatar, points, `PLAYING`/`WAITING`, seat tag) sits bottom-left in every mode, 3P/4P opponent hand labels show avatar, seat pill, name, points, and active `TURN`/`THINKING...`, and the top-center banner shows `YOUR TURN` or `P{seat} · {name}'S TURN`.
- Top-right table controls are compact icons with `aria-label`/`title` tooltips: a speech-bubble **chat** toggle with a small unread dot, an eye icon with spectator count, the gear settings button, and a four-corner fullscreen toggle; players also keep the chips pill. The eye icon opens the roster drawer (players, scores, current-turn highlight, spectators) for both players and spectators instead of an always-visible sidebar.
- The waiting room always shows **COMMS** chat; at the table the chat icon opens a collapsible drawer with a small unread dot while closed. Messages are plain text, trimmed and capped at 140 characters, rate-limited client-side to 1/sec, tagged with the sender's name, role/seat, timestamp, and glyph, and capped at the last 40.
- P2P chat is relayed by the host alongside state over the same PeerJS connections. Cloud chat uses Supabase Realtime **Broadcast** on `portau-chat-<code>` with no database write per message; waiting-room chat seeds into the table drawer.

## Rules implemented

- 56-card deck: 4 suits × ranks A–K plus 4 Jokers. Each of the 2–4 players holds 4 cards, and one random non-Joker card opens the 13-slot board. Turns rotate to the next seat modulo `playerCount`, resetting that seat's 4 single trades and fresh-card list.
- Normal cards go only to their matching rank. Jokers go to any open slot. Score 2 outside two cards, 4 between uneven gaps, and 7 when centred; Ace and King can only score 2.
- Empty slots show dim cyan hints for 4-point plays and a bright glow for 7-point plays.
- A matching real card played onto a Joker slot steals that Joker into your hand for 0 points and ends the turn. There is no swap limit.
- **Trade 1 Card**: drag a card to the bottom-right discard plaque. Costs 1 point, up to 4 trades per turn, does not end the turn, and freshly drawn cards cannot be traded again in the same turn (`Fresh card cannot be traded this turn`). Turn state and fresh cards are tracked per seat in `draws[]` and `drawnThisTurn[][]`.
- **Trade All & End Turn**: available only with no playable cards (`Requires no playable cards`), costs 0 points, discards the hand, draws 4, and ends the turn.
- Playing a card or stealing a Joker ends the turn and refills your hand to 4 (as far as the deck allows). `PASS TURN` is disabled while you hold a playable card.
- **Turn timer**: on by default (45 seconds), toggled under Settings → `CONTROLS / GAMEPLAY` (`portau.turnTimer`). New Bot / Custom Create / Quick Match rooms record `turnLimitSec` (45 or 0); joining an existing room uses its limit and rematches preserve it. The top-center `⏱ {n}s` countdown turns crimson and pulses at ≤10 seconds; at 0 the current player times out (local, P2P host, or Cloud current player), discards and refills their hand to 4, and advances the turn. Turning the timer off hides it and never times out.
- **Stuck-hand auto-end**: after a single-card trade, if the player has no playable card and no legal trade left (no points, no trades, or only fresh cards), their turn ends automatically (hand refilled up to 4, next player's trades/fresh list reset).
- The match ends when all 13 slots are filled **or** the deck is exhausted, checked after `play`, `trade`, `tradeAll`, and `timeout` (never after `pass` only). Highest score wins; ties return stakes.
- Final screen shows the winner (or `DRAW`) and final scores, then **REMATCH (SAME ROOM)** or **LEAVE TO LOBBY** (spectators see **LEAVE SPECTATE** and no rematch). Online rematches collect `rematchVote`s from every human seat; bots accept automatically. Rematch preserves `playerCount`, mode, stake, seated identities/stacks, and spectators. Local bot matches restart instantly. The button becomes disabled `WAITING FOR OPPONENT...` after you vote.

The top-right `⚙` button opens **Settings** with `HOW TO PLAY`, `RULES`, `CONTROLS / GAMEPLAY` (including `TURN TIMER (45S)` and `DRAG AND DROP ONLY`), `PROFILE` (summary plus **OPEN PROFILE PANEL**), and `SESSION` tabs (room code, active mode badge, and `LEAVE ROOM`).

## Chips and market

- Both players start with 100,000 chips. Chip grants use `addChips` actions and sync through the same revision-guarded `rooms.state` path as game moves.
- When the match finishes with a unique winner, every loser pays `min(chips, bet)` (floored at 0) into the pot and the winner receives `bet × (playerCount − 1)` exactly once per match via `chipsSettled`. Ties leave chips unchanged. Profile chips are saved after settlement and after ad/purchase grants for all seats. Rematches require enough chips to cover the same stake.
- The top-right chips pill opens **TAU MARKET**. Rewarded ads grant +5,000 chips after a 5-second simulated transmission with a 30s placeholder cooldown and 3-claim daily limit.
- Chip packs are simulated purchases: `// TODO: Integrate Stripe / Warframe-style payment provider` is in `ChipStoreModal.tsx`.
- `// TODO: Replace with Ezoic Game SDK rewardedBreak()` is in `AdPlaceholderModal.tsx`.

## Notes

- No reference screenshot was supplied with the spec, so the layout follows the written visual description.
- Hand cards use a fixed-position pointer ghost that follows the cursor; the source card dims until drop.
- RLS policies are open for demo use; tighten them before exposing the project publicly.
- Blind-hand redaction is client-side prototype masking. Move it to a Supabase RPC/Edge Function before public competitive play.
- `npm run build` passes TypeScript with zero errors; Vite reports only a chunk-size warning.

## Disclaimer

Unofficial fan-made project. Not affiliated with, endorsed by, or associated with Digital Extremes Ltd. or Warframe. Warframe and related names/assets are trademarks of Digital Extremes Ltd. This project uses original/inspired geometric UI only and no official Warframe logos or copyrighted game assets.
