# Bots Swarm (`orca-plugin-bots-swarm`)

A crisp, blank-canvas panoramic visualization and live collaboration plugin for **Orca Desktop**, built to view and operate dozens of Orca Bots, auto-spawned Child Workers, and Tier-3 Subagents across local and paired servers (`1001` / `1002` / `1003`) in real time.

## Key Capabilities

1. **Zero-Friction Entry Points**
   - **Bottom-left Status Bar**: live badge (`Bots Swarm · N 活跃` / `N 待确认`), click to open full-width canvas.
   - **Full-Width Blank Canvas (`.botswarm`)**: shortcut `Cmd+Shift+B` (`Mod+Shift+B`), Command Palette `Bots Swarm: Open Panoramic Canvas`, or tab-bar `+ → Bots Swarm Canvas`. Automatically creates `.bots-swarm/.gitignore` (`*`) so Git repos stay clean.
   - **Right Sidebar Overview Panel**: quick live list, KPI counters, and one-click expand to full canvas.
   - **Global Persistence**: manual edges, node coordinates, group frames, and domain tags persist globally via `orca.storage` across workspaces, with `.botswarm` snapshot sync and JSON export/import.

2. **Orca-Native Minimalist Avatar-Token Canvas**
   - Follows Orca's native monochrome design system (auto-follows Orca Light / Dark theme by default, with manual Light / Dark toggle).
   - Each Bot renders as a compact `54×54` rounded-square Orca mascot avatar token (loaded dynamically at runtime from local Orca desktop resources without bundling copyrighted assets) + minimal 1-line label, scaling cleanly to 30–50+ Bots on one screen.
   - Calm semantic status indicators right on each avatar: `working` (luminous breathing halo + live emerald dot), `needs-you` (amber halo + clickable top-right counter badge), `waiting`, `failed`, `paused`, and serene `idle`.

3. **3-Tier Live Fission (Bot → Child Worker → Subagent)**
   - Collects live topology across local and paired environments via official `orca` CLI (`environment list`, `bot list/chats/item list`, `orchestration run-list/worker-list/inbox`, `worktree ps`, `agent list`).
   - Auto-expands active child workers as satellite branch cards while keeping settled historical workers neatly collapsed inside each Bot card (toggleable per Bot).
   - Discovers Tier-3 Subagents from observe-only hooks (`agent.tool.before` / `agent.tool.after`), local Antigravity transcripts, Claude Code subagent logs, Codex rollouts, and optional non-blocking SSH probes for paired hosts.

4. **Bilateral Bot Wiring & Animated Collaboration Arrows**
   - Drag from any Bot card's hover port onto another Bot card to create a collaboration wire, edit its description and relation mode (`Dispatch` / `Handoff` / `Review` / `Question` / `Sync`), preview exact outgoing messages for **both** Bots (including cross-host `--on <server>` flags), and click **「确认建联并通知双方 Bot」** to deliver real `orca orchestration send` messages to both sides.
   - Real-time `handoff` / `question` / `worker_done` calls automatically animate the corresponding edge with flowing dashes, moving light particles, live status pills (`调用中` / `等待回复` / `刚回传`), and synchronized linked halos.

5. **1-Click `Needs you` Decisions & Right Floating Complete Chat Drawer**
   - Click any Bot card's `⚠ 待确认` badge to open an Orca-style `Needs you` decision modal with context, clickable options (`Recommended` highlighted), custom text reply, and preview confirmation — delivered via `orca agent send`.
   - Click any Bot card to open a **floating right-side complete Orca chat drawer** powered by `orca agent read` and `orca agent send` (chat history, Markdown rendering, collapsible tool pills, inline `Needs you` cards, live composer) plus tabs for **Items & Fission Tree** and **Bot Config** (`orca bot set` model/effort, local `SOUL.md`/`MEMORY.md` editor, `orca bot tools` MCP management, native settings, and safe deletion).
   - Quick **`+ 新建 Bot`** uses a dual-channel design: native Orca UI trigger via `orca computer` when authorized, seamlessly falling back to an Orca-isomorphic CLI form (`orca agent installed` / `orca agent models` / `orca bot create --offer`).

## Installation

```sh
orca plugin install HelloAnner/orca-plugin-bots-swarm
```

Zero runtime npm dependencies — ready to run directly in Orca Desktop (`>=1.4.300`).

## Permissions Requested

- `workspace:read` — read workspaces, branches, and live changes
- `workspace:write` — open `.botswarm` canvas tabs and focus workspaces/terminals
- `agent:read` — observe live agent status changes
- `history:read` — read local agent session history metadata
- `storage:own` — persist global topology positions, manual edges, and group frames
- `settings:own` — store user preferences (refresh interval, theme mode, SSH probe toggle)

## Development & Verification

```sh
orca plugin types . --json
npx tsc --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```
