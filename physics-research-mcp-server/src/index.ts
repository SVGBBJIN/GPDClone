/**
 * physics-research-mcp-server
 *
 * Standalone MCP server consolidating GPD's (Get Physics Done) reusable
 * physics-research tooling into one server usable by any MCP client,
 * including Claude web (which only reaches remote HTTP MCP servers, not the
 * local stdio processes GPD normally installs). No project state, no GPD
 * installation, and no filesystem dependency at runtime — every tool is
 * either a pure function over bundled reference data or a call to a public
 * external API (arXiv; optionally Wolfram|Alpha with a user-supplied key).
 *
 * Tool families:
 *   - physics_dimensional_check / physics_limiting_case_check / physics_symmetry_check
 *     Structural verification checks (dimensional bookkeeping, documented
 *     limits, symmetry-verification strategy lookup).
 *   - physics_subfield_conventions / physics_check_conventions / physics_diff_conventions
 *     Notation/sign-convention reference and validation across 14 subfields.
 *   - physics_list_protocols / physics_get_protocol / physics_search_protocols
 *     56-entry research methodology library (renormalization group, path
 *     integrals, tensor networks, numerical relativity, ...).
 *   - physics_list_error_classes / physics_get_error_class / physics_check_computation_description
 *     104-entry catalog of characteristic LLM physics errors with detection
 *     strategies and worked examples.
 *   - arxiv_search / arxiv_get_paper
 *     arXiv's public API, directly.
 *   - wolfram_alpha_query
 *     Optional, requires a user-supplied WOLFRAM_APP_ID.
 *   - gpd_list_agent_roles / gpd_get_agent_role / gpd_find_agent_role_for_task
 *     Lookup over GPD's 24 specialist agent role prompts (planner, executor,
 *     verifier, referee, ...) — a lookup tool, not an orchestrator; see
 *     tools/agents.ts for the scope note on what this can and can't replicate.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerVerificationTools } from "./tools/verification.js";
import { registerConventionTools } from "./tools/conventions.js";
import { registerProtocolTools } from "./tools/protocols.js";
import { registerErrorCatalogTools } from "./tools/errors.js";
import { registerArxivTools } from "./tools/arxiv.js";
import { registerWolframTools } from "./tools/wolfram.js";
import { registerAgentTools } from "./tools/agents.js";

export const SERVER_NAME = "physics-research-mcp-server";
export const SERVER_VERSION = "1.0.0";

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  registerVerificationTools(server);
  registerConventionTools(server);
  registerProtocolTools(server);
  registerErrorCatalogTools(server);
  registerArxivTools(server);
  registerWolframTools(server);
  registerAgentTools(server);

  return server;
}
