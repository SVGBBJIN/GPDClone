---
name: gpd-orchestrate
description: Run a GPD-style multi-agent research phase in Claude Code or Cowork — decompose a research goal into dependency-ordered tasks, spawn a role-appropriate subagent per task (waves in parallel), verify each result before marking it done, and hand back a phase summary. Use when the user wants to actually execute a multi-step physics (or similarly rigorous) research phase with real parallelism and verification, not just get advice in one role. Requires the physics-research-mcp-server connector and this session's native task/agent tools (TaskCreate, TaskList, TaskGet, TaskUpdate, Agent).
---

# GPD Orchestrate

This skill retrofits GPD's actual execution loop — plan into dependency-ordered
tasks, spawn a specialist per task, verify before accepting, repeat until
done — onto the primitives a Claude Code/Cowork session already has natively:
the shared task board (`TaskCreate`/`TaskList`/`TaskGet`/`TaskUpdate`) and
subagent spawning (`Agent`). It's the multi-agent counterpart to the
`gpd-role` skill: `gpd-role` adopts one persona in the current conversation;
this skill runs a whole phase with real parallel workers and a verification
gate, the way GPD does inside an installed project.

**Honest scope**: this reproduces GPD's *orchestration mechanics* (dependency
scheduling, spawn-per-task, verify-before-accept), not its full contract
system. GPD's real `PLAN.md` carries a rigorous contract (claims, hypotheses,
acceptance tests, forbidden proxies, uncertainty markers —
`plan-contract-schema.md`) and persists state to `STATE.md` / checkpoint
files across sessions. This skill uses a lighter task/dependency model and
the task board's own persistence — good enough to actually get parallel,
verified execution, not a byte-for-byte GPD implementation.

## Prerequisites

- The `physics-research-mcp-server` MCP connector, for `gpd_find_agent_role_for_task`,
  `gpd_get_agent_role`, and the `physics_*` verification tools.
- Native task/agent tools in this session: `TaskCreate`, `TaskList`, `TaskGet`,
  `TaskUpdate`, `Agent` (and `ListAgents`/`SendMessage` if you need to check on
  or redirect a running teammate). If any of these aren't available, tell the
  user this skill needs them and fall back to `gpd-role` for single-role work.

## Step 1 — Get the phase goal and break it into tasks

Ask (or infer from the conversation) what the phase needs to accomplish. Then
decompose it the way `gpd-planner` would:

- Call `gpd_get_agent_role` with `slug: "gpd-planner"` and read its role prompt
  for the actual decomposition judgment (parallel-optimized, 2-3 tasks per
  wave, dependencies from mathematical/computational prerequisites, not
  from arbitrary ordering).
- Produce a task list where each task has: a short `subject`, a full
  `description` (concrete enough that a subagent can execute it without
  asking follow-ups), and `depends_on: [<other task subjects>]` (empty for
  wave 1).
- If the user hands you an actual GPD `PLAN.md`, read its task breakdown and
  dependency graph directly instead of inventing one — respect what it says.
- Keep this list visible to the user (a short numbered plan) before you start
  spawning anything. This is your only checkpoint before execution — get
  confirmation on the shape of the plan for anything non-trivial or costly.

## Step 2 — Register the plan on the task board

For each task, call `TaskCreate` with `subject`/`description`. Then, for
every task that has dependencies, call `TaskUpdate` on it with
`addBlockedBy: [<ids of the tasks it depends on>]`. Keep a local map of
subject → task ID — you'll need it constantly.

This is the direct analogue of GPD's wave structure: tasks with an empty
`blockedBy` are wave 1; a task becomes eligible the instant everything in its
`blockedBy` is `completed`.

## Step 3 — Spawn one subagent per eligible task

Call `TaskList`. For every task that is `pending`, has no `owner`, and has an
empty (or fully-completed) `blockedBy`:

1. Resolve the role: call `gpd_find_agent_role_for_task` with the task's
   description. Take the top match (default to `gpd-executor` if nothing
   scores — it's GPD's default writable implementation role). For a task
   that is clearly a check/review rather than new work, prefer a
   `verification`/`review`-family role directly.
2. Call `gpd_get_agent_role` for that slug and read its `portability_note`.
3. Spawn with the `Agent` tool. Build the subagent's prompt as:
   - The role's `prompt` text, with the portability translation from
     `gpd-role` applied (GPD file paths / other-GPD-agents / `gpd-mcp-*`
     tool references → this session's actual tools, especially the
     `physics_*` verification/convention/protocol tools where the role
     would call out to GPD's verification server).
   - The specific task `description` from Step 1, stated as the concrete
     job to do right now.
   - An explicit return contract: "When done, state (a) what you produced
     and where, (b) any assumptions or open questions, (c) a one-line
     PASS/BLOCKED/FAILED status." GPD's real handoff is more structured
     than this; this is the minimum that lets you act on the result.
   - Set `run_in_background: true` whenever you're spawning more than one
     task in this wave — that's what makes the wave actually parallel.
     Only use `run_in_background: false` for a single, immediately-blocking
     task.
4. Immediately after spawning, `TaskUpdate` that task to
   `status: "in_progress"` and `owner: <a name for the spawned agent, e.g.
   its task subject or role slug>`.

Spawn every eligible task from the current wave in the same turn (multiple
`Agent` calls with no dependency between them belong in one response) — don't
spawn them one at a time across turns, or you lose the parallelism this whole
retrofit exists to provide.

## Step 4 — Verify each result before accepting it

When a spawned agent reports back (you'll get notified; do not poll):

1. Read its result. If it self-reported FAILED or BLOCKED, don't verify —
   decide whether to retry, reassign, or surface the blocker to the user.
2. Otherwise, run a verification pass before marking the task complete —
   this is the step most retrofits skip, and it's the one that matters most:
   - For anything with an equation, unit, or symmetry claim: call the
     relevant `physics_dimensional_check` / `physics_symmetry_check` /
     `physics_limiting_case_check` yourself, or spawn a small `gpd-verifier`-
     or `gpd-check-proof`-rolled agent (via `gpd_get_agent_role`) if the
     check is substantial enough to warrant a fresh, skeptical pass rather
     than you grading your own spawn's work.
   - For a literature/citation claim: sanity-check against `arxiv_get_paper`
     rather than trusting the subagent's citation formatting.
3. Only call `TaskUpdate` with `status: "completed"` once verification
   passes. If it fails, keep the task `in_progress`, create a new task
   describing the fix needed with `addBlockedBy` pointing back at nothing
   (it's immediately actionable) and `addBlocks` pointing at any downstream
   task that shouldn't proceed until the fix lands, then spawn a fix agent
   for it.

## Step 5 — Advance to the next wave

Call `TaskList` again. Any task whose `blockedBy` are now all `completed` and
which has no `owner` is newly eligible — repeat Step 3 for it. Continue until
`TaskList` shows no `pending` tasks left.

## Step 6 — Hand back a phase summary

Once every task is `completed`, summarize for the user the way GPD's
`verify-work`/`progress` would: what was produced, what was verified and how,
any assumptions or open questions the subagents flagged, and what the
natural next phase would be. If the user is working in a real project
directory, offer to write this as a durable file (a `SUMMARY.md` or similar)
so it survives past this conversation — the task board itself does not
persist the way GPD's `STATE.md`/checkpoints do.

## When not to use this

- A single question or single-role task — use `gpd-role` instead; spawning a
  wave for one task is pure overhead.
- The user is inside an actual installed GPD project — use GPD's real
  commands (`plan-phase`, `execute-phase`, `verify-work`); they get the real
  contract schema, checkpointing, and convention locks this skill
  approximates but doesn't fully replicate.
- Tasks that don't decompose into independently-checkable units — if
  everything is one tightly coupled derivation, one subagent (or you,
  directly) doing it end-to-end beats fragmenting it across a task board.
