# Portau Web

Browser-based 2-player Warframe-inspired card duel. React 18 + Vite + TypeScript + Tailwind v4 + Framer Motion.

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
- PeerJS WebRTC works best on the same network or simple NATs; strict/corporate NATs may need a TURN server for P2P connections to succeed.
- Custom Lobby and Quick Match use PeerJS peer IDs (`portau-room-CODE`, `portau-qm-<mode>-<bet>`). The host is authoritative and broadcasts state.

## Option B — Cloud mode (Supabase)

1. Copy `.env.local.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
2. Run `supabase/migrations/001_rooms.sql` and `supabase/migrations/002_accounts_matchmaking.sql` in the Supabase SQL Editor.
3. In Supabase Auth, disable **Confirm email** (Cloud accounts sign up with a synthetic `${username.toLowerCase()}@portau.local` email).
4. In Supabase Storage, confirm the public `avatars` bucket created by migration 002.
5. Use **Custom Lobby → CREATE ROOM / JOIN ROOM** with a 4-letter code, or **ONLINE QUICK MATCH**.

Never commit `.env.local`, `.env`, or real keys. `.env.local.example` is the only committed env file.

## Accounts

- **SIGN IN / PROFILE** works in both modes. Cloud mode uses Supabase Auth + `profiles`; P2P/Local mode stores registered accounts in browser-local storage.
- Profiles store `username`, `chips` (default 100,000), `glyph_id`, and `avatar_url`; chips persist on every profile save.
- Guest sessions work offline via `localStorage`. Select one of 8 glyphs under **PROFILE → AVATAR / GLYPH**.
- Avatar uploads work in both modes: Cloud uploads to the public `avatars` bucket; Local mode resizes to a 128x128 JPEG data URL (max 150KB after resize) and saves it to the local profile.
- **REMOVE UPLOAD** restores the selected glyph.

## Lobby

Three modes:

1. **PLAY VS CEPHALON HONRA** — instant local match.
2. **CUSTOM LOBBY** — **CREATE ROOM** or **JOIN ROOM** with a 4-letter code. Join failures throw exactly `Room not found or already started`; revision conflicts throw exactly `Room changed while joining. Try again.` The waiting room shows the code + **COPY**, the mode badge, both player identities, **LEAVE ROOM**, and **START WITH CEPHALON HONRA**.
3. **ONLINE QUICK MATCH** — **FIND ONLINE MATCH** shows `SEARCHING FOR OPPONENT...`, an elapsed timer, and an animated radar. **CANCEL SEARCH** cleans up; after 15s, `NO PLAYERS FOUND — PLAY VS CEPHALON HONRA` starts a local match. Quick match uses public waiting rooms plus `matchmaking_queue`; the lower room code is the deterministic host.

The selected game mode persists in `localStorage` under `portau.gamemode` and carries into custom and online rooms. Narrow portrait phones are asked to rotate; landscape phones use the same desktop layout as larger screens.

### Stakes

Starting a bot match, creating a custom room, or quick match first opens the **MATCH WAGER** modal. Pick **CASUAL (0)**, **500**, **1,000**, **5,000**, **10,000**, or a custom number, then **CANCEL** or **CONFIRM & CONTINUE** (labelled `START MATCH`, `CREATE ROOM`, or `SEARCH MATCH`). Values above your balance clamp to `MAX: ◇ {chips}` and unaffordable presets are disabled. Joining an existing custom room skips the modal and keeps that room's stake. `clampBet(bet, chips)` and `reconcileBet(prefA, chipsA, prefB, chipsB)` apply on every join path: matching preferences stand, disagreements pick one at random, and the result is capped by both balances. Quick match pairs by mode **and** stake: P2P uses `portau-qm-<mode>-<bet>` peer IDs, and Cloud filters public rooms and `matchmaking_queue` by `bet`/`stake`. The waiting room and searching radar show `STAKE: ◇ X`.

## Game modes

- **Standard (Official Portau)**: both hands are visible face-up.
- **Blind Hand**: your hand stays visible; the opponent's hand renders as face-down Orokin card backs. Opponent card objects are redacted to opaque IDs before render, so ranks, suits, and joker status never enter the DOM. Played cards and stolen Jokers reveal on the board. The host selects the mode in the Lobby; it persists in `rooms.state.gameMode` and survives rematches.

## Rules implemented

- 56-card deck: 4 suits × ranks A–K plus 4 Jokers. Both players hold 4 cards, and one random non-Joker card opens the 13-slot board.
- Normal cards go only to their matching rank. Jokers go to any open slot. Score 2 outside two cards, 4 between uneven gaps, and 7 when centred; Ace and King can only score 2.
- Empty slots show dim cyan hints for 4-point plays and a bright glow for 7-point plays.
- A matching real card played onto a Joker slot steals that Joker into your hand for 0 points and ends the turn. There is no swap limit.
- **Trade 1 Card**: drag a card to `DRAG HERE TO DISCARD AND DRAW`. Costs 1 point, up to 4 trades per turn, does not end the turn, and freshly drawn cards cannot be traded again in the same turn.
- **Trade All & End Turn**: available only with no playable cards (`Requires no playable cards`), costs 0 points, discards the hand, draws 4, and ends the turn.
- Playing a card or stealing a Joker ends the turn and refills your hand to 4. `PASS TURN` is disabled while you hold a playable card.
- The match ends when all 13 slots are filled. Highest score wins.
- Final screen shows the winner and score, then **REMATCH (SAME ROOM)** or **LEAVE TO LOBBY**. Online rematches require both players; the button becomes disabled `WAITING FOR OPPONENT...` after you vote. Local bot matches restart instantly.

The top-right `⚙` button opens **Settings** with `HOW TO PLAY`, `RULES`, `CONTROLS / GAMEPLAY` (including `DRAG AND DROP ONLY`), `PROFILE`, and `SESSION` tabs (room code, active mode badge, and `LEAVE ROOM`).

## Chips and market

- Both players start with 100,000 chips. Chip grants use `addChips` actions and sync through the same revision-guarded `rooms.state` path as game moves.
- When the 13th slot fills, the winner gains the stake and the loser pays it (floored at 0), exactly once per match. Ties leave chips unchanged. Profile chips are saved after settlement and after ad/purchase grants for both Cloud and P2P/Local seats. Rematches require enough chips to cover the same stake.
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
