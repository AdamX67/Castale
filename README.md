# Castale

A real-time multiplayer **strategy tower defence** with built-in room chat. Hold the keep, spend smart, and out-plan your friends.

![mode](https://img.shields.io/badge/modes-solo%20%C2%B7%20co--op%20%C2%B7%20versus-7dd3a0)

## Play

```bash
npm install
npm run dev        # http://localhost:5173
```

Open the page, pick a name, then choose **Practice solo**, **Create room** or join with a 5-letter code. Share the invite link (`?room=CODE`) with a friend — they land straight in your lobby.

## What's in the box

**Strategy first.** Seven towers, each with three upgrade levels and a distinct job:

| Tower | Cost | Role |
| --- | --- | --- |
| **Spark** | 30 | fast single-target arcs, hits air |
| **Cryo** | 50 | chills whole pushes — the backbone of a holding line |
| **Tox** | 70 | poison that **ignores armour** |
| **Blast** | 80 | splash shells, ground only |
| **Buff** | 90 | no attack — boosts damage & range of towers in its field |
| **Chain** | 100 | lightning that hops across 4 targets |
| **Rail** | 120 | long range, pierces all armour, slow |

Damage math is transparent: armour subtracts flat from most hits, so arrows bounce off Brutes and Shieldbearers while poison, mortars and ballistas don't care. Eight enemy types (runners, flyers, menders that heal their allies, splitters, bosses) arrive across 25 hand-tuned waves, then an endless scaled mode.

Economy decisions matter: finishing a wave pays out, banked gold earns **interest**, and calling a wave early pays an **early-call bonus**. Build wide or upgrade tall — both are viable.

**Multiplayer**
- **Co-op** — one shared treasury, one keep, everyone builds on the same board. The host simulates; guests send build/upgrade/wave actions.
- **Versus** — both players defend their own keep against the same wave script, and can spend gold to send raids (Swarm, Armour, Air, Titan) at their rival. First keep to fall loses.

**HUD** follows a neon tactical-console layout: wave + state pill and score up top, gold/lives at right, the tower dock along the bottom with hotkeys underneath.

| Key | Action |
| --- | --- |
| `1`–`7` | select tower |
| `Space` | launch wave |
| `U` / `X` | upgrade / sell selected tower |
| `F` | toggle ×2 speed |
| `P` | pause |
| `M` | mute |
| `B` | open shop sheet |
| `Enter` | chat |
| `Esc` | cancel |

**Chat** sits in a slide-out drawer: press <kbd>Enter</kbd> in game, with quick-chat chips for the usual coordination. Messages persist per room.

## Architecture

```
index.html            screens: lobby, waiting room, game, results
src/main.js           UI wiring, HUD, chat, multiplayer glue
src/config.js         towers, enemies, waves, raid specs, map path
src/game/engine.js    deterministic simulation (no DOM) — testable in Node
src/game/render.js    canvas renderer (blueprint grid, neon lane, vector tower icons, effects)
src/net.js            Supabase transport: realtime channel + REST fallback
```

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

Supabase Realtime is used where available; every path (chat, presence, state, actions) also has a REST polling fallback so matches keep running on networks that block websockets.

Credentials come from `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` if set, otherwise the bundled publishable project key.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Vite dev server on `0.0.0.0:5173` |
| `npm run build` | production bundle in `dist/` |
| `npm run preview` | serve the built bundle |

## Licence

MIT — see [LICENSE](LICENSE).
