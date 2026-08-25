# physics-research-mcp-server

A standalone MCP server that consolidates [GPD (Get Physics Done)](https://github.com/psi-oss/get-physics-done)'s
reusable physics-research tooling into one server any MCP client can use —
including **Claude web**, which only connects to remote HTTP MCP servers
(Settings → Connectors), not the local stdio processes GPD normally installs
inside a runtime like Claude Code.

No project state, no GPD installation, and no filesystem dependency at
runtime. Every tool is either a pure function over bundled reference data or
a call to a public external API (arXiv; optionally Wolfram|Alpha with a
user-supplied key).

## Tools

| Tool | What it does |
|---|---|
| `physics_dimensional_check` | Verify `[M][L][T][Q][Theta]`-annotated equations balance dimensionally |
| `physics_limiting_case_check` | Check that limiting-case analysis is documented; suggest missed standard limits |
| `physics_symmetry_check` | Look up the verification strategy for a claimed symmetry (Lorentz, gauge, parity, CPT, ...) |
| `physics_subfield_conventions` | Recommended notation/sign-convention defaults for 14 physics subfields |
| `physics_check_conventions` | Validate a proposed convention set (resolve aliases, flag unknown keys/non-standard values) |
| `physics_diff_conventions` | Diff two convention sets field-by-field |
| `physics_list_protocols` | List the 56 bundled research-methodology protocols |
| `physics_get_protocol` | Fetch one protocol's full content by slug |
| `physics_search_protocols` | Keyword-search the protocol library |
| `physics_list_error_classes` | List the 104-entry catalog of characteristic LLM physics errors |
| `physics_get_error_class` | Fetch one error class's description, detection strategy, and worked example |
| `physics_check_computation_description` | Given a description of a calculation, surface the error classes most likely to apply |
| `arxiv_search` | Search arXiv's public API (no auth) |
| `arxiv_get_paper` | Fetch metadata for one arXiv ID |
| `wolfram_alpha_query` | Short-answer Wolfram\|Alpha query (requires a free `WOLFRAM_APP_ID`; degrades gracefully without one) |
| `gpd_list_agent_roles` | List GPD's 24 specialist agent role definitions (planner, executor, verifier, referee, ...) |
| `gpd_get_agent_role` | Fetch one agent's full role prompt, to adopt its responsibilities/judgment for a task |
| `gpd_find_agent_role_for_task` | Given a task description, suggest which GPD role fits best |

The protocol library and error catalog are compiled once from GPD's bundled
reference corpus (`scripts/build-data.mjs`) into static JSON checked into
`src/data/` — the server never reads the GPD repo at runtime, so it deploys
anywhere with zero dependency on GPD being installed.

## Local development

```bash
npm install
npm run build
npm start                       # stdio transport, for Claude Code / Claude Desktop / MCP Inspector

TRANSPORT=http PORT=3000 npm start   # Streamable HTTP transport, same code path as the Vercel deploy
```

Test with the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node dist/local.js
```

Regenerate the bundled data from a GPD checkout (only needed if GPD's source
reference docs change):

```bash
node scripts/build-data.mjs /path/to/gpdclone/repo/root
```

## Deploying so Claude web can reach it

Claude web only connects to MCP servers over HTTP at a public URL (Settings →
Connectors → Add custom connector), so a local `stdio` process is not
reachable from it — you need a deployed instance.

This repo is set up to deploy on [Vercel](https://vercel.com) as-is:

```bash
npm install -g vercel   # if not already installed
vercel deploy --prod
```

That serves the MCP endpoint at `https://<your-deployment>.vercel.app/api/mcp`.
In Claude web: **Settings → Connectors → Add custom connector**, paste that
URL, and the 15 tools above become available in any conversation.

Any other Node-capable host works too (Render, Fly.io, Railway, a VPS): run
`npm run build && TRANSPORT=http PORT=<port> npm start` behind HTTPS, and
point Claude web at `https://<host>/mcp` instead.

### Optional: Wolfram|Alpha

`wolfram_alpha_query` works without any setup — it just returns setup
instructions until configured. To enable it, get a free AppID at
https://developer.wolframalpha.com/access and set `WOLFRAM_APP_ID` as an
environment variable on your deployment.

## Design notes

- **Stateless by design.** Every request creates a fresh server + transport
  (`sessionIdGenerator: undefined`), matching how serverless platforms scale
  and avoiding cross-request state bugs. There is no database and no per-user
  data — a convention set or protocol lookup is only ever as durable as the
  arguments you pass it.
- **Ported, not re-exported.** The verification and convention logic here is
  a direct TypeScript port of GPD's Python implementation
  (`gpd-mcp-verification`, `gpd-mcp-conventions`), with the project-file
  persistence layer removed since a general web MCP has no project directory
  to persist into.
- **Two tool families are new, not ported**: `arxiv_search`/`arxiv_get_paper`
  reimplement arXiv access directly against the public Atom API rather than
  GPD's `arxiv-mcp-server` bridge (which adds GCS caching and ar5iv
  translation layers not needed for a standalone server), and
  `wolfram_alpha_query` talks to the Short Answers API rather than GPD's
  `wolframscript`-based bridge (which assumes a local Wolfram Engine
  install).
- **Left out of this server** (GPD-specific, not portable to a stateless
  web MCP): `gpd-mcp-state` (project/phase/checkpoint tracking) requires a
  live GPD project directory on disk and has no meaning without one.

## GPD's agent roles: what's exported, what isn't

`gpd_list_agent_roles` / `gpd_get_agent_role` / `gpd_find_agent_role_for_task`
expose the text of GPD's 24 agent role definitions (`src/gpd/agents/*.md` in
the GPD repo — planner, executor, verifier, debugger, referee, notation
coordinator, and more), compiled the same way as the protocol/error data
(`scripts/build-data.mjs` → `src/data/agent-roles.json`, checked in, no
runtime dependency on the GPD repo).

**These are lookup tools, not GPD's agentic framework by themselves** — an
MCP server can only hand a client tools and data to call, it can't spawn
anything on its own. But Claude Code and Cowork sessions *do* natively have
what orchestration needs: subagent spawning (the `Agent` tool) and a shared,
dependency-aware task board (`TaskCreate`/`TaskList`/`TaskGet`/`TaskUpdate`).
Combined with these lookup tools, that's enough to actually retrofit GPD's
orchestration mechanics — not just its role text. Two companion skills do
that, at two different scopes:

- **`skills/gpd-role/`** — adopt *one* GPD role for the current task, in the
  current single-agent conversation. Resolves the role, reads its
  `portability_note`, translates GPD-specific mechanics (its own file paths,
  other GPD agents by name, its own `gpd-mcp-*` tools) into what's actually
  available, and carries on as that role.
- **`skills/gpd-orchestrate/`** — run a whole *phase*: decompose a goal into
  dependency-ordered tasks, register them on the native task board, spawn a
  role-appropriate subagent per eligible task (wave-parallel, using the
  `Agent` tool), verify each result with the `physics_*` tools before
  accepting it, advance waves as dependencies clear, and hand back a phase
  summary. This is the multi-agent counterpart — real parallel workers and a
  verification gate, the way GPD's `execute-phase` → `verify-work` loop
  works inside an installed project. It approximates GPD's orchestration
  mechanics, not its full contract schema (claims/hypotheses/acceptance
  tests) or its cross-session state persistence (`STATE.md`, checkpoints) —
  see the skill's own "Honest scope" section for exactly what carries over.

Both work in Claude Code and in **Claude Cowork**, which share the same
Skill mechanism.
