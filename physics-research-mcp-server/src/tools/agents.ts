/**
 * GPD agent role lookup: exposes GPD's 24 specialist agent role definitions
 * (planner, executor, verifier, debugger, referee, ...) as retrievable text
 * so a calling model can adopt the same role/responsibilities/persona
 * outside of a GPD-installed runtime.
 *
 * Important scope note: this is a LOOKUP tool, not an orchestrator. An MCP
 * server can only expose tools and data for a client to call — it cannot
 * itself spawn subagents, run a planning/execution loop, or manage
 * checkpoints the way GPD's command system does inside Claude Code. Calling
 * `gpd_get_agent_role` gets you the same role prompt GPD would hand that
 * agent; actually *acting it out* (adopting the persona for the rest of the
 * conversation, or spawning it as a subagent) is up to the calling client —
 * e.g. a Claude Code/Cowork Skill that calls this tool and then follows the
 * returned prompt, or a Task/subagent spawn seeded with it.
 *
 * The role prompts also reference GPD-internal machinery (GPD_INSTALL_DIR
 * templates, other GPD agents by name, CONTEXT.md/STATE.md conventions,
 * other gpd-mcp-* tools) that won't resolve outside an installed GPD
 * project — the *responsibilities and judgment* transfer, the *exact file
 * paths and tool names* do not.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import agentRolesData from "../data/agent-roles.json" with { type: "json" };

interface AgentRole {
  slug: string;
  name: string;
  description: string;
  role_family: string | null;
  tools: string[];
  prompt: string;
}

const AGENT_ROLES = agentRolesData as AgentRole[];
const ROLES_BY_SLUG = new Map(AGENT_ROLES.map((r) => [r.slug, r]));
const SLUGS = AGENT_ROLES.map((r) => r.slug) as [string, ...string[]];
const ROLE_FAMILIES = Array.from(new Set(AGENT_ROLES.map((r) => r.role_family).filter((f): f is string => f !== null)));

const PORTABILITY_NOTE =
  "This role prompt was authored for GPD running inside an installed Claude Code/Gemini/Codex " +
  "session, and references GPD-specific machinery (file paths under {GPD_INSTALL_DIR}, other GPD " +
  "agents by name, gpd-mcp-* tools, CONTEXT.md/STATE.md conventions) that will not resolve outside " +
  "a GPD project. Adopt the responsibilities, judgment, and output discipline described — treat " +
  "GPD-specific tool/file references as illustrative of the *kind* of action expected, not as " +
  "literal available tools, unless you are actually inside a GPD project.";

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// ─── list_agent_roles ───────────────────────────────────────────────────────

const ListAgentRolesInputSchema = z
  .object({
    role_family: z
      .string()
      .optional()
      .describe(`Optional filter. Known families: ${ROLE_FAMILIES.join(", ")}`),
  })
  .strict();
type ListAgentRolesInput = z.infer<typeof ListAgentRolesInputSchema>;

// ─── get_agent_role ─────────────────────────────────────────────────────────

const GetAgentRoleInputSchema = z
  .object({
    slug: z.enum(SLUGS).describe("Agent identifier, from gpd_list_agent_roles (e.g. 'gpd-planner')."),
  })
  .strict();
type GetAgentRoleInput = z.infer<typeof GetAgentRoleInputSchema>;

// ─── find_agent_role_for_task ───────────────────────────────────────────────

const FindAgentRoleInputSchema = z
  .object({
    task: z
      .string()
      .min(3)
      .max(500)
      .describe("Free-text description of the task at hand, e.g. 'check this derivation for sign errors'."),
  })
  .strict();
type FindAgentRoleInput = z.infer<typeof FindAgentRoleInputSchema>;

function scoreRole(role: AgentRole, queryTokens: string[]): number {
  const descTokens = tokenize(role.description);
  let score = 0;
  for (const qt of queryTokens) {
    if (descTokens.includes(qt)) score += 3;
  }
  return score;
}

export function registerAgentTools(server: McpServer): void {
  server.registerTool(
    "gpd_list_agent_roles",
    {
      title: "List GPD Agent Roles",
      description: `List GPD's ${AGENT_ROLES.length} specialist agent role definitions (planner, executor,
verifier, debugger, referee, notation coordinator, ...).

Each role is a full persona/responsibility definition GPD spawns as a
subagent for a specific job in the research workflow — e.g. gpd-executor
carries out plan tasks, gpd-verifier runs decisive physics checks,
gpd-referee writes an adversarial peer review.

Args:
  - role_family (string, optional): filter by family. Known families:
    ${ROLE_FAMILIES.join(", ")}

Returns JSON with each role's slug, name, description, and family. Fetch the
full role prompt with gpd_get_agent_role(slug).

Examples:
  - Use when: browsing which GPD role fits a task before adopting one
  - Use when: role_family="review" -> surfaces the five gpd-review-* peer-review roles
  - Don't use when: you already know which role you want (use gpd_get_agent_role directly)`,
      inputSchema: ListAgentRolesInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ role_family }: ListAgentRolesInput) => {
      let roles = AGENT_ROLES;
      if (role_family) {
        roles = roles.filter((r) => r.role_family === role_family);
      }
      const items = roles.map((r) => ({
        slug: r.slug,
        name: r.name,
        description: r.description,
        role_family: r.role_family,
      }));
      const output = { schema_version: "1.0.0", total: AGENT_ROLES.length, count: items.length, roles: items };
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "gpd_get_agent_role",
    {
      title: "Get A GPD Agent Role Prompt",
      description: `Fetch the full role prompt for one GPD agent by slug, so you can adopt the same
responsibilities and judgment for a task.

This is a LOOKUP tool, not a subagent spawner: it returns the text GPD would
hand that agent when spawning it. Actually acting in that role — following
its responsibilities for the rest of the task — is up to you as the caller.
The prompt was authored for an installed GPD project, so GPD-specific file
paths, other-agent references, and gpd-mcp-* tool calls inside it won't
resolve standalone; adopt the responsibilities and discipline, not the
literal tool references (see the returned portability_note).

Args:
  - slug (string): agent identifier from gpd_list_agent_roles, e.g.
    "gpd-planner", "gpd-verifier", "gpd-referee", "gpd-executor".

Returns JSON with the role's name, description, declared tools (as used
inside GPD), and its full role prompt text.

Examples:
  - Use when: about to plan a multi-step derivation and want gpd-planner's exact framing
  - Use when: slug="gpd-referee" -> returns the adversarial peer-review role prompt
  - Don't use when: the slug is unknown (call gpd_list_agent_roles or gpd_find_agent_role_for_task first)`,
      inputSchema: GetAgentRoleInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ slug }: GetAgentRoleInput) => {
      const role = ROLES_BY_SLUG.get(slug);
      if (!role) {
        return {
          content: [{ type: "text", text: `Error: no agent role with slug '${slug}'. Call gpd_list_agent_roles to see valid slugs.` }],
        };
      }
      const output = {
        schema_version: "1.0.0",
        slug: role.slug,
        name: role.name,
        description: role.description,
        role_family: role.role_family,
        declared_tools: role.tools,
        portability_note: PORTABILITY_NOTE,
        prompt: role.prompt,
      };
      const text = `# ${role.name}\n\n${role.description}\n\n---\n\n${role.prompt}\n\n---\n\nPORTABILITY NOTE: ${PORTABILITY_NOTE}`;
      return { content: [{ type: "text", text }], structuredContent: output };
    }
  );

  server.registerTool(
    "gpd_find_agent_role_for_task",
    {
      title: "Find The Best GPD Agent Role For A Task",
      description: `Given a free-text task description, suggest which GPD agent role fits best.

Args:
  - task (string): free-text description of what you're about to do, e.g.
    "check this derivation for sign errors" or "write an adversarial review of this paper".

Returns JSON with the best-matching roles ranked by relevance. Fetch the full
prompt for the top match with gpd_get_agent_role(slug).

Examples:
  - Use when: you know what you need to do but not which GPD role maps to it
  - Use when: task="design a numerical experiment to test this hypothesis" -> surfaces gpd-experiment-designer
  - Don't use when: you already know the role slug (use gpd_get_agent_role directly)`,
      inputSchema: FindAgentRoleInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ task }: FindAgentRoleInput) => {
      const queryTokens = tokenize(task);
      const scored = AGENT_ROLES.map((r) => ({ role: r, score: scoreRole(r, queryTokens) }))
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

      const results = scored.map((s) => ({
        slug: s.role.slug,
        name: s.role.name,
        description: s.role.description,
        role_family: s.role.role_family,
        score: s.score,
      }));
      const output = { schema_version: "1.0.0", task, count: results.length, matches: results };
      if (results.length === 0) {
        return {
          content: [{ type: "text", text: `No specific role matched '${task}'. Call gpd_list_agent_roles to browse all ${AGENT_ROLES.length}.` }],
          structuredContent: output,
        };
      }
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );
}
