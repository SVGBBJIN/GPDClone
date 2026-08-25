---
name: gpd-role
description: Adopt one of GPD (Get Physics Done)'s 24 specialist physics-research agent roles — planner, executor, verifier, debugger, referee, notation coordinator, and more — for the current task. Use when the user asks to plan/verify/debug/review a physics derivation, wants a second opinion in an adversarial-referee style, or names a GPD role directly (e.g. "review this like gpd-referee would").
---

# GPD Role

This skill lets you adopt one of GPD's specialist agent personas for the current
task, using the `physics-research-mcp-server` MCP connector (tools prefixed
`gpd_*`). It is a **role lookup and adoption pattern**, not GPD's actual
orchestrator: it will not spawn parallel subagents, manage phase/plan state,
or checkpoint across turns the way GPD's own command system does inside an
installed GPD project. What it *does* give you is the same role framing,
responsibilities, and judgment GPD hands that agent — useful standalone, in
Claude Code, or in Cowork.

## Prerequisite

The `physics-research-mcp-server` MCP connector must be available in this
session (added as a custom connector pointing at a deployed instance, or via
local stdio config). If its `gpd_*` tools aren't visible, tell the user to
add it first — see that project's README for deploy instructions.

## Steps

1. **Resolve the role.**
   - If the user named a specific GPD agent (e.g. "gpd-referee", "the
     verifier", "act as gpd-planner"), call `gpd_get_agent_role` with that
     slug directly. Slugs are `gpd-<name>`, e.g. `gpd-planner`, `gpd-executor`,
     `gpd-verifier`, `gpd-debugger`, `gpd-referee`, `gpd-notation-coordinator`.
   - Otherwise, call `gpd_find_agent_role_for_task` with a short description
     of what the user actually wants done, and take the top-scoring match.
     If nothing scores meaningfully, call `gpd_list_agent_roles` and ask the
     user which fits, rather than guessing.

2. **Read the returned role prompt in full**, including its
   `portability_note`. That note is load-bearing: the prompt was written for
   GPD running inside an installed project, so it references GPD-specific
   file paths (`{GPD_INSTALL_DIR}/...`), other GPD agents by name, GPD's own
   `gpd-mcp-*` tools, and conventions like `CONTEXT.md`/`STATE.md`/`PLAN.md`.
   None of that resolves standalone.

3. **Adopt the role for the current task**, translating GPD-specific
   mechanics into what's actually available in this session:
   - "Return structured results to the orchestrator" → just answer the user
     directly, structured the way the role prompt describes.
   - References to reading/writing GPD project files (`PLAN.md`,
     `STATE.md`, checkpoints) → skip these unless the user is actually
     working inside a GPD project in this session; otherwise treat the
     *content* those files would carry (assumptions, decisions, verification
     targets) as things to state inline instead.
   - References to other `gpd-mcp-*` tools (`mcp__gpd_verification__*`,
     etc.) → use this connector's own `physics_dimensional_check`,
     `physics_symmetry_check`, `physics_limiting_case_check`,
     `physics_check_conventions` and the protocol/error-catalog tools
     instead, where the role would call out to verification.
   - References to spawning other GPD agents → if the task genuinely needs
     another role's expertise partway through, surface that to the user
     rather than silently trying to simulate a multi-agent handoff.
   - Everything else — the role's actual judgment, standards, what it
     checks for, how skeptical or rigorous it is, its output format — carry
     over as written.

4. **State which role you're operating as** at the start of your response
   (e.g. "Reviewing as gpd-referee would: ..."), so the user knows the frame
   you're applying and can ask for a different one.

## When not to use this

- The user just wants a normal answer, not a specific adversarial/rigorous
  frame — don't invoke a role reflexively for every physics question.
- The user is already working inside an actual GPD project (has `GPD/` with
  `PROJECT.md`/`STATE.md` and the GPD runtime installed) — there, use GPD's
  real commands (`plan-phase`, `verify-work`, etc.) instead of this skill;
  they get the real orchestration, checkpointing, and state this skill
  cannot replicate.
