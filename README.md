# Castale

A real-time multiplayer **strategy tower defence** with built-in room chat. Hold the keep, spend smart, and out-plan your friends.

![mode](https://img.shields.io/badge/modes-solo%20%C2%B7%20co--op%20%C2%B7%20versus-7dd3a0)

## Play

```bash
npm install
npm run dev        # http://localhost:5173
```

Open the page, pick a name, then choose **Practice solo**, **Create room** or join with a 5-letter code. Share the invite link (`?room=CODE`) with a friend — they land straight in your lobby.

### Chat

- **Status header** — a live dot plus `ROOM ABC12 · LIVE`, `RECONNECTING · <reason>`, `SOLO TRANSCRIPT` or `OFFLINE ROOM`, so you always know whether messages are actually leaving the device.
- **Delivery states** — a sent message appears immediately, dimmed and marked `sending…`, then gains its timestamp. If delivery fails the bubble stays put, turns red with `not delivered`, and offers an inline **RETRY** instead of vanishing or being duplicated.
- **Grouping** — messages are separated by `Today` / `Yesterday` / date dividers, and each shows its local time plus `· you` on your own.
- **Empty state** — a short "nothing said yet" hint with the `C` shortcut, shown until the first line is posted.
- **Unread** — the floating button badges up to `9+` while the drawer is closed, and a **↓ NEW MESSAGES** pill appears only if you're scrolled up.
- **Mute** — the bell in the header silences the badge and persists in `localStorage`.
- **Input** — a `0/240` counter that warns past 200, `enterkeyhint="send"` for mobile keyboards, and a 16px font on small screens to stop iOS zooming on focus.
- **Mobile** — the drawer becomes a bottom sheet at 82dvh with a grab handle, swipeable quick chips, and safe-area padding.

### Home screen

The landing page leads with the pitch rather than a form: a perspective grid backdrop with ambient glow, a hero card (`Build the line. Hold the wave.`) with **Play solo** as the primary action, and four live stats — best wave (local + account), wave count, tower count and open rooms.

- **Play solo** starts immediately; **Create / join room** scrolls to the setup panel, highlights it and focuses the callsign field.
- Setup is one column (callsign, mode, privacy, create, then an `or join with a code` divider), with open rooms and the briefing beside it — one column on mobile, where the hero stats and buttons stack.
- The refresh button reuses the existing room loader and also updates the live-room counter.

### Saving a run

The `▣ SAVE` chip in the top bar (or `Ctrl+S`) writes the current run to `localStorage` under `castale.save.v1`, and single-player runs **autosave** on every wave change, build and eight-second heartbeat.

- A save holds gold, lives, wave, kills, leaks, elapsed time, every tower with its level and spend, and any charms you bought.
- Quitting to the lobby also saves, so you don't lose a run by accident. The home screen then shows a **SAVED RUN** card with the mode, wave, tower count and age, offering **Resume** or **Discard**.
- Resuming re-creates the towers and charms and drops you into the prep phase of the wave you stopped on — mid-wave saves restart that wave rather than restoring enemies mid-flight.
- Runs end for real at victory/defeat: the save is cleared so the card doesn't offer a dead run.

**Cloud saves.** Sign in and the save lives in Supabase (`castale_saves`, one row per account) as well as local storage, so a run started on your phone resumes on a laptop.

- `castale_save_game(jsonb)` upserts your row, `castale_load_game()` returns it, `castale_clear_game()` deletes it. All three are security-definer functions scoped to `auth.uid()`, so a row is unreachable by any other account, and anonymous callers get `not_signed_in`.
- The RPC rejects anything that isn't a version-1 object, so a malformed save can't wedge a resume.
- Autosaves are debounced to one network write every 6 seconds; an explicit SAVE or quitting the lobby pushes immediately. Failed writes are marked offline, retried when the tab becomes visible, and the resume card shows `☁ cloud`, `☁ offline` or `this browser`.
- On sign-in the cloud save is pulled only if it's **newer** than the local one, so a stale server row can never undo progress on the device you're using.

### Charms

The shop (`B` or the SHOP button) now has two tabs. **Charms** are one-time purchases that bend the whole run — they persist until the keep falls and can only be bought *during* a game:

| Charm | Effect |
| --- | --- |
| Keystone Charm | +1 life at the start of every wave (caps at 20) |
| Gilded Coffer | Interest jumps from 6% to 11%, cap 110g |
| Lodestone | Every kill pays 30% more gold |
| Whetstone | Enemy armour counts for 8 less on every hit |
| Sands of Time | Enemies move 12% slower, permanently |
| Anvil Sigil | Selling a tower refunds its full cost |

Prices scale 4% per wave so late-run buys are a real decision. Owned charms appear as a strip above the build dock, and the shop tile flips to `ACTIVE THIS RUN`. Effects live in `Game.charm()` / `Game.buyCharm()` and are applied at the exact point that matters — bounty on kill, armour in `damage()`, speed in `updateEnemies()`, interest in `endWave()` — so none of them is cosmetic.

### Difficulty

Four settings, chosen in the lobby and remembered per device. Everything is one multiplier table (`DIFFICULTIES` in `config.js`) applied inside the engine, so there is no separate code path per mode.

| | Lives | Start gold | Enemy HP | Enemy speed | Bounty | Wave reward |
| --- | --- | --- | --- | --- | --- | --- |
| **Easy** | 30 | ×1.25 | ×0.80 | ×0.90 | ×1.15 | ×1.20 |
| **Medium** | 20 | ×1.00 | ×1.00 | ×1.00 | ×1.00 | ×1.00 |
| **Hard** | 12 | ×0.85 | ×1.28 | ×1.10 | ×0.92 | ×0.90 |
| **Nightmare** | 5 | ×0.70 | ×1.60 | ×1.22 | ×0.85 | ×0.80 |

- The HUD carries a difficulty chip beside the wave number, and the life bar normalises to that mode's maximum (5 lives shows as full, not 25%).
- Best waves are recorded **per difficulty** in `localStorage` (`castale.best.<mode>`); the hero stat reads `NIGHTMARE · W7`. Scores are reported with the mode appended, e.g. `solo:hard`.
- The choice is written into saves, so a resumed run keeps its difficulty, and a single dumb build-everything bot reaches waves 25 / 20 / 10 / 5 on easy → nightmare — the ladder is real, not cosmetic.

### Four maps

| Map | Grid | Notes |
| --- | --- | --- |
| **The Long Road** | 30 × 16 (1320×704) | the original wide board; desktop default |
| **The Spiral Keep** | 16 × 24 (704×1056) | portrait board that winds down to the keep; phone default |
| **The Cascade** | 18 × 26 (792×1144) | second portrait board with short switchbacks and an air shortcut |
| **Serpent Circuit** | 26 × 18 (1144×792) | double switchback — one tower covers two lanes |

`MAPS` in `config.js` builds each map from `{ cols, rows, path, air }` — axis-aligned segments only (a diagonal throws instead of hanging). `MAP.current` is the board in play: the engine caches per-map path lengths, and the renderer reads its width, grid, lane and core through it, so adding a map is a config entry rather than a code change.

Map choice is a five-way picker in the lobby — **Auto**, **30 × 16**, **16 × 24**, **18 × 26**, **26 × 18** — persisted in `localStorage`. Auto picks the board that fits the *stage* (`fitMapToStage`): the tall board for a genuinely portrait stage (a phone played upright, an iPad in portrait or Split View), and the wide board for a landscape stage — including the rotated phone shell, whose element box is landscape even though the phone is upright. An explicit pick still has to fit the stage; custom and community maps keep their author's grid, a resumed run keeps its own map, and the map key is written into saves.

### Light mode

The lobby, HUD, chat and sheets have a light palette as well as the native
neon-dark one. The **LIGHT MODE** button sits in the lobby's meta row, and the
in-game top bar has a ☀/🌙 toggle too. The choice is stored as
`localStorage['castale.theme']` and applied to `<html data-theme>` before the
first paint, so a reload does not flash the wrong theme. The game board and its
sprite art keep their dark neon look in both modes.

### Guest mode

**PLAY AS GUEST** starts a solo run immediately, without an email account. It is
an isolated in-memory session: the callsign is `GUEST`, save/resume is hidden,
`Ctrl+S` cannot write a save, best-wave/best-score/Rail progress is not written,
runs are not posted to account history or the leaderboard, and gems, skins and
badges stay on a blank transient profile. Chat is hidden and every chat entry
point (buttons, `Enter`, `C`) is guarded. Rooms and the daily challenge still
require an email account, so a guest cannot join other players.

Entering guest mode snapshots the signed-out player's local view and restores it
on exit; it never deletes an existing save or overwrites `castale.meta`.

### Board size on phones

The map is 30x16 tiles, so on a portrait phone the *width* is the limit: at 412px wide it renders about 408x218. Two changes help:

- The shell is sized with `100dvh`, not `100vh`: on iOS/iPadOS `100vh` is the *largest* viewport (Safari toolbars hidden), so a `100vh` grid pushed the dock under the chrome. Every region of the game grid now has a named area — top bar, board, dock, hotkeys — and the dock owns its own grid (charms, powers + controls, tower strip). Auto-placed children used to create implicit columns and a 24px dock row; on a phone the board was 53px wide.
- A **zoom** button joins the controls on touch screens (100% → 150% → 200%, remembered in `localStorage`). Zoomed in, the board expands past the stage and pans. The zoom is applied by `Renderer.resize()` — the old CSS `width: var(--board-zoom)` was overridden by the renderer's inline pixels, so the button did nothing.
- The canvas backing store follows the rendered size and device pixel ratio, and re-measures on `ResizeObserver`, `visualViewport` (Safari toolbar/keyboard), orientation and `castale:orientation`. It writes both axes, so a stale measurement can never squash one axis of the art.
- Sprite panels use `background-size: contain`, never `100% 100%`. The tower dock's square icons and the shop's wide button art therefore scale uniformly and centre in their cards; stretching them into a wide, short box flattened the towers.

### Tower dock on small screens

The build bar is the busiest part of the HUD, so it adapts rather than shrinking:

- Every tower card shows the atlas art **plus a real DOM name**, a one-line subtitle (`SINGLE TARGET`, `SPLASH · GROUND`, `SLOWS ENEMIES`, …) and its cost — the label used to be baked into the sprite image, which got cropped to nothing once the cards were squeezed on a phone.
- Below 760 px wide (or 620 px tall) the dock becomes a single horizontally scrollable strip of 78 px cards with snap scrolling; picking a tower scrolls it into view. Icons dim and read `LOCKED / WAVE 8` until Rail unlocks.
- Short landscape phones get a tighter card and the wave counter hides, keeping the board as large as possible.

### Music & the Kalam typeface

- **Music** is generated at runtime with the same Web Audio synth as the effects — there is still not a single audio file in the repo. Two layers share one lookahead scheduler: a slow `Am F C G` pad with a sparse arpeggio in the lobby, and a driving `Am Am F G` bass pulse on the board. A warlord on the map swaps in a faster, darker `Am G#m F E` boss progression, and the score stops on the results screen.
- **Controls** — the `♪` button in the HUD (or <kbd>N</kbd>) toggles the score; <kbd>M</kbd> still mutes only the effects. The lobby's **♪ SOUND & MUSIC** chip (or right-clicking the HUD button) opens a panel with an on/off switch and a volume slider. Both settings persist in `localStorage` (`castale.music`, `castale.musicVol`).
- **Behaviour that matters** — nothing is created before a first gesture, notes are scheduled ~1.2 s ahead from a `setInterval` lookahead (so the score keeps time while the game is paused), a scene change fades out every live voice instead of leaving notes hanging, and a backgrounded tab suspends the context.
- **Kalam** (a hand-written brush face) is now the display typeface for the wordmark, the hero title, sheet headings and `h2`s. Body copy stays on Rajdhani and numbers stay on JetBrains Mono, so the hand-written look never hurts readability.

### Accounts & room privacy

- **Sign in with email and password** — that is the only way in. The chip in the lobby header opens the same sheet, and pressing **PLAY SOLO**, **CREATE ROOM** or **DAILY CHALLENGE** without a session opens it for you. Sessions persist through Supabase auth, so the next visit is already signed in.
- **The callsign is not editable.** It is derived from the email (`adamle11046@gmail.com` → `adamle11046`), shown in the lobby as a locked, dimmed read-out with a "from your account" note, and follows the account everywhere: the HUD, rooms, chat and the leaderboard. Renaming yourself by retyping it was the old behaviour and is gone.
- An email account still needs a nickname row, or it could sign in and still lose every run with *"Sign in to post a score"*. `castale_ensure_nickname(nickname)` creates or adopts that row for the signed-in user, records ownership in `castale_nickname_owners`, and stamps the legacy `pin_hash` column with a server-side derived value so the row cannot be claimed by any other path. A taken nickname falls back to a suffixed variant instead of blocking the sign-in.
- **The session decides whose row a call touches.** `castale_submit_run`, `castale_report_run`, `castale_report_wave`, `castale_check_unlock` and `castale_publish_map` all resolve the player through `castale_my_nickname()` and ignore the nickname argument the browser sends. A forged nickname can therefore no longer post scores to, or publish maps under, somebody else's name.
- Profiles live in `castale_profiles`: display name, **best wave**, **Rail unlock**, and games played. They're restored on load and saved through `castale_report_progress()` at the end of every run.
- **Room privacy** is chosen at creation:
  - **Public** — appears in the lobby list for anyone to join.
  - **Private** — hidden from the list; only people you send the invite link (`?room=CODE`) to can join.
  The waiting room labels which one you're in, and private rooms carry a `private` badge wherever they appear.
- `castale_list_rooms()` is a security-definer RPC that only ever returns public lobby rooms, so private codes can't be enumerated even if a client queries the table directly.

### Admin panel

Signing in as an allow-listed email (currently **adamle11046@gmail.com**) reveals a `⚙ ADMIN` button in the in-game top bar and a small **ADMIN** side tab that works from the lobby as well.

- **Gate:** the list lives in `castale_admins`, a table with no RLS policies and no grants to `anon`/`authenticated` — only security-definer functions can read it. Every admin RPC calls `castale_require_admin()`, which raises `not_authorised` unless `auth.jwt() ->> 'email'` matches. Hiding the button is cosmetic; the database is the real gate.
- **Tabs:** *Rooms* (status, privacy, player count; delete a room or purge just its chat), *Accounts* (best wave, games, grant/revoke the Rail tower, reset counters, remove a profile), *Chat* (latest 100 messages across all rooms, purge all), *Scores* (recent runs).
- Admins can't delete their own profile, and every rendered value is HTML-escaped.
- Add another admin with `select castale_admin_add_admin('someone@example.com');` while signed in as an existing admin.

#### Admin cheats

While signed in as an admin, an `ADMIN` bar appears above the board with three toggles:

- **∞ GOLD** — builds, upgrades and raids are never charged. Gold *earned* is still tracked normally, so a run doesn't inflate the treasury; the HUD shows `∞`.
- **GOD MODE** — leaked enemies are destroyed at the gate but cost no lives, so the keep can't fall. Lives stay where they are.
- **SKIP WAVE** — drops the prep countdown to zero.

Cheats live on the sim (`game.godMode`, `game.infiniteGold`) and every spend funnels through `Game.charge()`, so there is no path around the flag. They're per-run: turn them off and the next game starts clean.

## What's in the box

**Strategy first.** Seven towers, each with three upgrade levels and a distinct job:

| Tower | Cost | Role |
| --- | --- | --- |
| **Spark** | 30 | fast single-target arcs, hits air |
| **Cryo** | 50 | chills whole pushes — the backbone of a holding line |
| **Tox** | 70 | poison that **ignores armour** |
| **Blast** | 60 | splash shells, ground only |
| **Buff** | 90 | no attack — boosts damage & range of towers in its field |
| **Chain** | 100 | lightning that hops across 4 targets |
| **Rail** | 90 | long range, pierces all armour, slow |

Damage math is transparent: armour subtracts flat from most hits, so arrows bounce off Brutes and Shieldbearers while poison, mortars and ballistas don't care. Arrive across 25 hand-tuned waves, then an endless scaled mode.

**Combat reactions**

- **SHATTER** — hit a *chilled* (Cryo) enemy with **Rail** or **Blast** and it takes **2.5×** damage with an ice-shard burst. Chaining shatters shows in the `SHATTER ×n` HUD chip.
- **Juggernauts** (Brutes) shrug off 60% of rapid fire unless they are chilled or hit by Rail.
- **Shieldbearers** start under an energy bubble that eats the first heavy hit (25+ damage).
- **Splitters** burst into two fast mini-spheres.
- **Disruptor** (wave 6+) pulses every 5s and stuns towers within 1.5 tiles for 2.5s.
- **Medic Drone** (wave 7+) tethers a green heal beam, restoring 3% HP/sec to nearby enemies until it dies.
- **Phase Runner** (wave 10+) blinks 2 tiles forward the first time it drops below half health.
- **Bosses** enrage below 50% HP: red aura, +35% speed and three extra scouts.

**Merging.** Select a tower with an identical, same-level tower beside it and press <kbd>M</kbd> (or the MERGE button) to fuse them into an **OVERCHARGED** tier: +45% damage and +8% rate per merge, stacked without a level cap. The merged tower keeps the gold spent on both, so selling stays fair.

**Juice.** Floating damage numbers that merge on rapid hits, screen shake on boss kills, and synthesised Web Audio effects (zap, freeze, boom, railgun crack, shatter, combo chime, wave alarm) positioned left-to-right across the board. No audio files — every sound is generated at runtime; mute with the 🔊 HUD button.

Economy decisions matter: finishing a wave pays out, banked gold earns **interest**, and calling a wave early pays an **early-call bonus**. Build wide or upgrade tall — both are viable.

**Rooms & co-op gold**

Room codes are **four letters** (`ABCD`), entered case-insensitively; links shared before the change still join, because `castale_join_room` accepts 4 or 5 characters. Inside a co-op room the shop sheet grows a **CO-OP TRANSFER** panel: pick 10-300 gold and send it to the shared treasury. A **10% courier fee** is taken in the engine, the transfer is not counted as income, and versus players get no such button — they send raids instead.

**Multiplayer**
- **Co-op** — one shared treasury, one keep, everyone builds on the same board. The host simulates; guests send build/upgrade/wave actions.
- **Versus** — both players defend their own keep against the same wave script, and can spend gold to send raids (Swarm, Armour, Air, Titan) at their rival. First keep to fall loses.

**HUD** follows a neon tactical-console layout: wave + state pill and score up top, gold/lives at right, the tower dock along the bottom with hotkeys underneath.

| Key | Action |
| --- | --- |
| `1`–`7` | select tower |
| `Space` | launch wave |
| `U` / `X` | upgrade / sell selected tower |
| `M` | merge with an identical neighbour |
| `F` | toggle ×2 speed |
| `P` | pause |
| `0` or `Shift+M` | mute |
| `B` | open shop sheet |
| `Enter` | chat |
| `Esc` | cancel |

**Starting a wave** uses the START button (bottom dock or on-board controls) — its subtitle shows the wave number and countdown (`WAVE 3 · 12S`), switching to `WAVE 3 · LIVE` mid-wave and `STANDBY` when nothing can launch.

**Chat** sits in a slide-out drawer: press <kbd>Enter</kbd> in game, with quick-chat chips for the usual coordination. Messages persist per room.

## Maps & the map editor

Four presets ship with the game:

| Map | Grid | Character |
| --- | --- | --- |
| **The Long Road** | 30 × 16 | the original wide board |
| **The Spiral Keep** | 16 × 24 | portrait board for phones |
| **The Cascade** | 18 × 26 | second portrait board; short switchbacks and an air shortcut |
| **Serpent Circuit** | 26 × 18 | double switchback — one tower covers two lanes |

**MAP EDITOR** (lobby → Map picker) lets you click tiles to draw a lane on a 20×16, 26×18, 16×24 or 30×16 grid. Clicking off-axis is split into two straight runs automatically, so you can never author a diagonal; undo, clear and a live tile/validity readout sit under the canvas. **TEST RUN** drops you straight onto your own map. **PUBLISH** wraps the path as jsonb and posts it to `castale_maps` — validation runs client-side (`validateMapDef`) *and* the server rejects anything with fewer than 2 points, more than 64, or a bad name. Publishing earns the **Map Architect** badge.

Other players' maps appear under the editor's **COMMUNITY MAPS** list and play immediately; **MAPS** in the admin panel lists them with a delete action.

## Accounts, gems & cosmetics

Sign in from the lobby chip with **email + password** (Supabase Auth). There is no nickname and no PIN field anywhere in the client: the old `castale_account_auth(nickname, pin_hash)` path has been revoked, along with `castale_buy_skin` and `castale_equip`, so the only way in is a real email session. Cosmetics are read and written by the session's own user id (`auth.uid()` → `castale_my_nickname()`), never by a client-supplied nickname.

No account is needed to play: **PLAY AS GUEST** keeps everything in `localStorage`, renders every owned cosmetic locally, and syncs nothing.

**Gems** pay out per cleared wave and per boss: `wave × 10 + ⌊wave / 5⌋ × 50`. The server computes this itself from the submitted wave, so a forged score cannot mint gems.

**Tower skins** re-tint every turret, platform and projectile on the canvas:

| Skin | Price | Look |
| --- | --- | --- |
| Default Neon | free | cyan arcs, white-hot cores |
| Golden Overlord | 250 ◈ | gold plating, molten gold trails |
| Cyber Dragon | 400 ◈ | emerald scales, crimson accents, ember trails |
| Galaxy Void | 600 ◈ | cosmic violet turrets, starlight plasma |

**Badges** are earned, never bought, and the equipped one rides beside your name in the HUD, the leaderboard and chat: Rookie, First Boss Slain, Shatter Master (25 SHATTERs in a run), Map Architect (publish a map) and Wave 20 Legend.

### Signing in as an administrator

Admin is an **email**, not a nickname. `castale_admins` lists the allow-listed addresses (`adamle11046@gmail.com` is the owner row), and every admin RPC re-checks `auth.jwt() ->> 'email'` inside `castale_require_admin()`. So the way in is the ordinary **email + password** form: sign in with an allow-listed address and the `ADMIN` button appears. This is now the same form everyone uses — there is no second, nickname-based login to escalate from.

### Moving the admin panel

The panel is a big overlay and it covers the board it is managing, which is
awkward when watching a live run. Its header is a **drag handle**: grab it and
the sheet moves anywhere on screen (`src/dragPanel.js`). The position is
remembered per panel in `localStorage` (`castale.panels`), a spot that no longer
fits the viewport falls back to centred (so a position set on a desktop cannot
strand the panel on a phone), the header always stays on screen so it can never
be dragged out of reach, and **⤢** in the header — or a double-click on the
header — re-centres it. Buttons inside the header keep working as buttons; their
presses never start a drag.

The **ADMIN** side tab (and the in-game `⚙ ADMIN` button) opens the same panel
from any screen. On a phone the sheet is also near full-bleed with a sticky
header, so it is usable before anyone moves it.

Hiding the button is only cosmetic. Someone with the URL and no allow-listed session gets `not_authorised` from the database.

### Forgot password

The **Forgot password?** link under the sign-in button is a real Supabase recovery flow, not a local check:

1. `resetPasswordForEmail(email, { redirectTo })` mails a one-time link. The target is `VITE_AUTH_REDIRECT` when set, otherwise the current page — Supabase only honours an origin on the project's redirect allow-list.
2. The link lands back on the app with `#access_token=…&type=recovery`. The auth client consumes it during init and fires `PASSWORD_RECOVERY`, which `account.js` turns into a `castale:recovery` event.
3. That opens **SET A NEW PASSWORD** (`#recoverModal`), which checks length and that both fields match, then calls `updateUser({ password })`. Identity was proven by the token, so nothing is trusted from the form except the new password.

A link that cannot be used — expired, already redeemed, or malformed — arrives as `#error_code=otp_expired` instead of a token, so no `PASSWORD_RECOVERY` ever fires. `account._readLinkError()` reads only the *error*, opens the sign-in sheet and says the link expired rather than leaving the player on a page that silently did nothing. Handing the token over is still the auth client's job; this code never parses it.

## Commander powers, drafts & the daily

### Commander powers (Q / W / E)

Three abilities that sit above the tower dock, each with a radial cooldown. The counters live on the engine (`game.powers`), not in the DOM, so a pause, a reload or a mirrored guest board all read the same numbers.

| Power | Key | Cooldown | Effect |
| --- | --- | --- | --- |
| Orbital EMP | `Q` | 45s | 3-tile shockwave, 3s stun, strips Shield bubbles outright. Arm it, then click the track. |
| Overclock Surge | `W` | 60s | Every tower fires **2×** for 6s; every hit is a golden critical. |
| Scrap Magnet | `E` | 30s | Kills pay **+35%** for 8s. |

`Escape` (or a second press) cancels an aim. A click that lands outside the grid is refused rather than wasted, and a power on cooldown says how long is left instead of silently doing nothing.

### Roguelike draft cards

Every fifth wave the Warlord drops a card, and the board freezes while you pick one of three. `tick()` refuses to advance while `game.draft` is set, so a wave cannot creep toward the core behind the overlay. Cards are permanent for the run and stack through `perks`:

| Card | Effect |
| --- | --- |
| Chain Reactor | SPARK jumps to **+2** targets, **+20%** per bounce |
| Absolute Zero | CRYO has a **20%** chance to freeze solid for 1.5s |
| Thermite Rounds | BLAST leaves burning plasma for 3s |
| Bounty Hunter | RAIL kills drop **+5g** |
| Overflow Capacitor | All power cooldowns **−25%** (capped, never free) |

The offer is seeded from `(runSeed, wave)`, so the same run re-rolled the same way; `1`/`2`/`3` pick without a mouse. A run takes at most five cards, and the pool never re-offers one you already hold.

### Daily mutator challenge

The lobby's **DAILY CHALLENGE** button seeds a solo run from today's UTC date (`YYYY-MM-DD`). Two of six modifiers are drawn deterministically, plus a wave seed, so everyone plays the same challenge on the same day. Runs carry the `DAILY` flag in the HUD and post to the leaderboard with their mutation in the mode tag.

The date hash gets a Murmur3 avalanche step per digit. FNV-1a alone barely moved between `2026-02-01` and `2026-02-02`, which collapsed a whole month onto six distinct pairs — the avalanche turns 28 days into 18.

### Easter eggs

- **Relic tile.** Each preset map hides one cracked tile off the lane, deterministic per map key but always on buildable ground. Five clicks shatter it into a **+25% range & damage** pad; it is remembered per map in `localStorage`.
- **PARTY MODE.** `↑ ↑ ↓ ↓` on the lobby swaps every enemy for a glowing neon capybara with a rainbow trail. It is cosmetic only, ignored while a text field has focus, and toggles back off with the same code.

## 1v1 versus: send-a-wave

Creating a **VERSUS** room plays the same map twice, each player on their own copy. The top-right **rival bar** shows their lives, wave and score from the state stream.

The **SEND A WAVE** drawer (`A`) spends gold for enemies plus permanent income:

| Send | Cost | Income | Effect |
| --- | --- | --- | --- |
| Rush Scouts | 40g | +5/wave | Six runners at their core |
| Shield Squad | 90g | +12/wave | Three Shieldbearers |
| EMP Saboteur | 140g | +18/wave | A Disruptor plus runners |
| Fog Jammer | 160g | — | Dims their grid for 5s |

Income is paid at the end of every wave and hard-capped at 400. Every value is re-resolved on the receiving side: an invented kind is dropped before it can reach the board, a role-mismatched send is ignored, and the fog length comes from the catalogue rather than the wire.

The first core to hit zero loses. The winner calls `castale_versus_win`, which is the only thing that can pay out: it checks the session, pays **100 gems** and the **1v1 Champion** badge once per 15-minute window, and `castale_versus_wins` has no RLS policies or grants at all. The browser cannot mint gems or award itself a badge.

## Leaderboard & anti-cheat

Every result leaves the game through a server-side function; the browser has no write access to `castale_scores` at all.

| Path | Function | Rows | Pays gems |
| --- | --- | --- | --- |
| Verified run (solo, co-op, versus) | `castale_submit_run` | `verified = true` | yes |
| Practice / guest / unfinished line | `castale_report_run` | `verified = false` | no |
| Admin correction | `castale_admin_*` | `verified = true` | no |

**`castale_submit_run`** takes the mode (`solo`, `coop`, `versus`) alongside the run and, before it writes anything:

- recomputes the SHA-256 of `nick|wave|score|kills|NEON_TD_SALT_2026` and rejects a mismatch, so a client that lies about its stats is caught without trusting the client;
- re-checks the stat ceiling server-side (`score ≤ wave × 12000`, `kills ≥ wave × 3`, `duration ≥ wave × 6`);
- refuses a **replay** — the same wave/score/kills inside 20 minutes returns `{ ok: false, duplicate: true }` instead of minting the gems again;
- caps a player at 120 verified runs a day;
- counts `new_best` from the stored best wave, not from the run counter.

The lobby board and the podium both read **verified rows only**, ordered by score, so an unranked practice line can never out-rank a real run. Direct inserts are gone: `castale_scores` exposes a `SELECT` policy for `anon`/`authenticated` and nothing else, which is what makes the hash check meaningful rather than decorative.

The board shows a **gold/silver/bronze podium**, filter tabs (ALL RUNS / EASY / MEDIUM / HARD / NIGHTMARE) and ranks 4-20 with your own row highlighted. A **NEXT RIVAL** pill tracks the player directly above you, and passing them throws a banner.

Scores are not taken on trust. The live numbers — `score`, `gold`, `wavesCleared`, `totalKills`, `shatters` and `runStartTime` — live inside a closed module scope in `src/anticheat.js` (never on `window`), and a run is only posted if:

- `wave >= 1` and `score > 0`
- `score <= wave × 12000`
- `kills >= wave × 3`
- `durationSec >= wave × 6`

It also carries a 64-char SHA-256 `runHash` over `nickname + wave + score + kills + NEON_TD_SALT_2026`. The server recomputes that hash in Postgres (`extensions.digest`), re-applies the same four rules, and writes the row with `verified = true` — a tampered client fails with `Run signature mismatch`.

## Motion

- **Jelly buttons.** Every interactive control squashes under the finger (a 160 ms two-axis compress on `:active`) and then rebounds with a small damped bounce. CSS owns the press; `wireJelly()` in `main.js` adds `.is-jelly` on `pointerup` and on Enter/Space, because the release bounce has to start after the pointer is gone and keyboard activation never fires a `pointer-up`. Filled buttons (primary, START, merge, raid) carry a glossy top highlight that appears on hover and dims on press, so the squash reads as soft jelly rather than a plain scale.
- **Transform only.** The whole effect is `transform` + `opacity`, so the dock, HUD and module grid never reflow mid-animation.
- **One delegated listener.** Controls injected later (shop cards, admin rows, community maps) animate without re-binding anything.
- **Reduced motion is honoured on both sides.** The media query neutralises the animations and `wireJelly()` returns early, so a user who asked for stillness gets a plain press.

## Playing on a phone

The board is 30x16, so a phone held upright has no room for it: the stage gets
whatever is left between the HUD and the tower dock, which used to be a strip of
tiles too small to tap. Castale now asks for landscape in three steps
(`src/orientation.js`):

1. **Real rotation.** On a phone that allows it, `screen.orientation.lock('landscape')`
   turns the tab on the first tap.
2. **Rotated shell.** Where the platform refuses — iOS Safari has no such API, and
   an Android rotation lock wins — `.gameRoot` (and the lobby, waiting room,
   results, sheets, chat and the 1v1 drawer) is turned 90 degrees with a CSS
   transform, so the phone is held upright while the game reads sideways. The
   stage is sized `100dvh x 100dvw` and rotated about its own corner, so it lands
   exactly on the screen with no JS-written sizes.

   Because that rotation *is* a `transform`, anything that slides in with a
   transform (the chat drawer, the 1v1 drawer) needs its open and closed states
   spelled out separately inside the rotated block. Writing the rotation
   unconditionally once froze the chat panel open — the ✕ did nothing and the
   player was stuck in chat.
3. **A card asking for a real turn**, only when the viewport is too short to give
   the rotated shell a usable width. **PLAY UPRIGHT ANYWAY** opts out
   (`castale.landscape = off`).

Because the canvas itself is never rotated, the drawing code is unchanged: only
the *input* is un-rotated, in `Renderer.clientToModel()`. A tap is mapped through
the rotated screen box back into model space, so it hits the tile the player is
looking at, and the range preview and aimed powers follow the same path.

The map picker follows the stage as well (`fitMapToStage`): a portrait preset is
kept only for a genuinely portrait stage, and a wide preset picked on an
upright phone is swapped for the wide/portrait board that actually fits instead
of being crushed. Custom and community maps keep their author's grid.

**iPads are not big phones.** A tablet keeps the normal responsive layout: it is
never rotated, even in a 507px Split View window, because it has the height for
the tall board. `isTablet()` checks the device screen (not the split window) and
touch capability; iPadOS identifies itself as a touch Mac. Sheets, the chat
drawer and the admin panel use the same swapped-shell geometry as the game, so
they cover the whole screen instead of a centre strip, and the admin drag maps
screen deltas through the rotation so it follows the finger.

## Form controls

Both `<button>` and `<input>` get a global reset (`font: inherit`, transparent background, `appearance: none`), because the user-agent's default fill is a light grey/white that glares on this theme. Anything that should look interactive opts back in with a class.

- **Text fields** use `.input` or the labelled `.field` wrapper: a small-caps mono label above a dark inset field, with a violet focus ring. `<select>` and the gold-amount number field follow the same treatment.
- **Autofill** is themed too: Chrome's yellow/white autofill fill is replaced with an inset box shadow in the panel colour, so a saved nickname does not flash white on load.
- **Native controls keep their own look** — checkboxes and radios opt back into `appearance: auto`, since a fully reset checkbox is invisible.
- Placeholders use `--dim2` rather than the UA grey, which is unreadable at this contrast.

## Robustness notes

A few invariants the code now relies on, because breaking them produced bugs that only showed up in play:

- **Entities stay typed.** A co-op guest rebuilds towers and enemies from the host's snapshot with `new Tower(...)` / `new Enemy(...)`, never as plain objects — the renderer calls `t.draw()` / `e.draw()` on the very next frame, and a snapshot only carries the fields the host serialises.
- **Snapshots are untrusted.** Every number in a remote snapshot is coerced and clamped, unknown `waveState` values are ignored, and malformed rows are dropped rather than spread into the game.
- **One simulator.** In co-op only the host ticks the engine; a guest's board mirrors the host's. A versus guest still simulates its own side. Leaving a room clears the guest seat, so the next solo run is not a mirror of a host that no longer exists.
- **Saved runs are repaired, not trusted.** `Game.fromSave()` coerces every number, clamps lives to at least 1 and gold to at least 0, ignores towers with unknown types / duplicate or out-of-bounds tiles, and survives a save that is missing half its fields.
- **Persisted state is rebuilt.** `meta` and the settings in `localStorage` are revalidated on load: unknown skins fall back to neon, unearned badges are unequipped, `owned` is a list of real skin keys, and gems are never negative.
- **A dead reset link is a state, not a no-op.** Supabase delivers a failure as `#error_code=…` and fires no `PASSWORD_RECOVERY`, so the page has to notice the error itself and say so; otherwise the player lands on a lobby with no explanation. Never parse the token to do this — only the error.
- **No credential in the bundle.** The shipped JS is public. Admin authority lives in Postgres (`castale_require_admin()`), and password recovery goes through Supabase's mailed token — there is no client-side secret or "decoy" gate anywhere.
- **A paused board is a real pause.** The draft overlay sets `game.draft`, and `tick()` returns immediately while it is set. Anything that advances the simulation behind a modal lets a wave walk into the core while the player is choosing a card.
- **Received values are re-resolved, never trusted.** A send-a-wave arrives as a kind string; the receiver looks it up in `ATTACKS` and clamps the fog, so a crafted action cannot invent an enemy, a cost or a duration.
- **`Number(null)` is 0.** Any "remembered setting" read checks for an unset key before converting, or a first-time player silently starts at zero.

## Architecture

```
index.html            screens: lobby, waiting room, game, results
src/main.js           UI wiring, HUD, chat, multiplayer glue, unlock gating
src/config.js         towers, enemies, waves, raid specs, map path
src/audio.js          synthesised sound effects (no audio files)
src/music.js          procedural score: menu / game / boss layers, lookahead scheduler
src/sprites/atlas.js  procedural sprite atlas (towers, enemies, fx, UI buttons)
src/game/entities.js  Tower / Enemy / projectile / particle classes (own draw + fps)
src/game/engine.js    deterministic simulation (no DOM) — testable in Node
src/game/render.js    canvas renderer: backdrop, lane pulses, sprite compositing
src/account.js        Supabase auth, profile sync, progress persistence
src/net.js            Supabase transport: realtime channel + REST fallback
src/powers.js         commander powers: cooldowns, EMP targeting, bounty maths
src/draft.js          roguelike cards, seeded offers, perk folding
src/daily.js          daily mutator rules, UTC date seeding
src/attacks.js        1v1 send-a-wave catalogue + receive-side validation
src/secrets.js        relic tile placement, cheat sequence, capybara palette
src/expansion.js      DOM layer for all of the above (paint + input only)
```

The expansion modules are pure where it matters: `powers.js`, `draft.js`, `daily.js`, `attacks.js` and `secrets.js` touch no DOM and no canvas, so every rule in this section is covered by a headless Node suite. `expansion.js` is the only one that reads `document`, and `main.js` owns the loop and the network.

### Sprite system

Every asset is drawn procedurally into an offscreen canvas at boot — no image files, no network fetches.

| Asset | Detail |
| --- | --- |
| Tower platforms | 3 detail tiers each (rivets + service arc → fins + second tube ring → winged brackets + node ring), one per type: SPARK, CRYO, BLAST, RAIL |
| Tower turrets | separate rotated sprite; layered on top of the platform, smoothly interpolated toward the closest enemy (angle lerp, never snaps) |
| Enemy sheets | 6-frame animations per type — SCOUT (pulsating dart + jet trail), BRUTE (segmented hex chassis, armour plates lifting in sequence), SHIELDER (diamond hull inside a rotating energy field), SPLITTER (unstable sphere with orbiting debris) → two MINI spheres on death |
| HP bars | drawn above enemies, green → amber → red by remaining health, with a slow drain shimmer |
| Projectiles | SPARK electric beam with impact crackle, CRYO spinning ice crystal → frost-shatter shards, BLAST expanding fireball with ember + smoke trail, RAIL thick purple lance with screen flash, PULSE, TIDE, plus chain-lightning arcs |
| Particles | pooled system (600+ concurrent) with per-kind sprites: spark, ember, smoke, shard, violet, tox, heal |
| Path | animated pulse-lines travelling along every lane segment |
| UI | HUD buttons rendered as neon sprites, cyan → magenta on hover; play/pause/speed icon buttons; locked overlay for gated towers |

All sprite layers composite with `globalCompositeOperation = 'lighter'` over a pre-blurred bloom copy for the neon glow.

### Unlocks

**RAIL** starts locked (locked overlay icon on its shop card). Reaching wave 8 unlocks it through Supabase:

```sql
select public.castale_report_wave('playername', 8);
-- → {"rail": true, "best_wave": 8}
```

Progress is checked on load with `castale_check_unlock` and mirrored to `localStorage` so solo play works offline.

The simulation never touches the DOM, so it can be run headless for balance work:

```bash
node -e "import('./src/game/engine.js').then(({Game})=>{const g=new Game({mode:'solo'});g.startWave();while(!g.gameOver&&g.wave<5)g.tick(1/60);console.log(g.wave,g.kills)})"
```

**Networking** uses Supabase:
- `castale_rooms` — lobby listing, room code, host name, mode
- `castale_messages` — persistent room chat
- `castale_states` — host snapshot for co-op guests
- `castale_actions` — guest actions (host tails this table), and in versus the guest's own board snapshot
- `castale_presence` — heartbeat-based online roster, cleaned up via `castale_tidy()`
- `castale_scores` — leaderboard shown on the results screen

Supabase Realtime is used where available; every path (chat, presence, state, actions) also has a REST polling fallback so matches keep running on networks that block websockets. Chat additionally falls back to channel broadcasts, then to a local transcript with a visible "chat offline" notice, so a message is never silently dropped.

> **Permissions note:** the castale tables need both RLS policies *and* table privileges for `anon`/`authenticated`. The migration `castale_grant_table_privileges` grants `SELECT, INSERT, UPDATE, DELETE` on all public tables plus `USAGE, SELECT` on sequences (and sets them as schema defaults). Without this, every chat insert is rejected.

Credentials come from `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` if set, otherwise the bundled publishable project key.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Vite dev server on `0.0.0.0:5173` |
| `npm run build` | production bundle in `dist/` |
| `npm run preview` | serve the built bundle |

## Licence

MIT — see [LICENSE](LICENSE).
