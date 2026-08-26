/**
 * LLM physics error catalog: 104 documented error classes describing the
 * characteristic mistakes language models make in physics calculations
 * (confused conventions, hallucinated identities, wrong combinatorial
 * factors), each with a detection strategy and a worked example. Bundled
 * from GPD's reference corpus (gpd-mcp-errors server's source data).
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import errorCatalogData from "../data/error-catalog.json" with { type: "json" };

interface ErrorClass {
  id: number;
  name: string;
  description: string;
  /** Absent on space-constrained deployments that drop the worked example — see README. */
  detection_strategy?: string;
  example?: string;
  domain: string;
  source_file?: string;
}

const ERROR_CATALOG = errorCatalogData as ErrorClass[];
const ERROR_BY_ID = new Map(ERROR_CATALOG.map((e) => [e.id, e]));
const DOMAINS = Array.from(new Set(ERROR_CATALOG.map((e) => e.domain)));

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function scoreError(entry: ErrorClass, queryTokens: string[]): number {
  const nameTokens = tokenize(entry.name);
  const descTokens = tokenize(entry.description);
  let score = 0;
  for (const qt of queryTokens) {
    if (nameTokens.includes(qt)) score += 5;
    if (descTokens.includes(qt)) score += 1;
  }
  return score;
}

// ─── list_error_classes ─────────────────────────────────────────────────────

const ListErrorClassesInputSchema = z
  .object({
    domain: z
      .string()
      .optional()
      .describe(`Optional substring filter on domain. Known domains: ${DOMAINS.join(" | ")}`),
    limit: z.number().int().min(1).max(150).default(104).describe("Maximum entries to return."),
  })
  .strict();
type ListErrorClassesInput = z.infer<typeof ListErrorClassesInputSchema>;

// ─── get_error_class ────────────────────────────────────────────────────────

const GetErrorClassInputSchema = z
  .object({
    id: z.number().int().min(1).max(104).describe("Error class ID (1-104), from physics_list_error_classes."),
  })
  .strict();
type GetErrorClassInput = z.infer<typeof GetErrorClassInputSchema>;

// ─── check_computation_description ─────────────────────────────────────────

const CheckComputationInputSchema = z
  .object({
    description: z
      .string()
      .min(5)
      .max(4000)
      .describe("Free-text description of the calculation being performed, e.g. 'computing Clebsch-Gordan coefficients for j=2 coupling' or 'Matsubara Green's function analytic continuation'."),
    limit: z.number().int().min(1).max(30).default(8).describe("Maximum candidate error classes to return."),
  })
  .strict();
type CheckComputationInput = z.infer<typeof CheckComputationInputSchema>;

export function registerErrorCatalogTools(server: McpServer): void {
  server.registerTool(
    "physics_list_error_classes",
    {
      title: "List LLM Physics Error Classes",
      description: `List the catalog of characteristic LLM physics errors (${ERROR_CATALOG.length} classes total).

Language models make physics errors that differ systematically from human
errors: confusing conventions between sources, hallucinating plausible-looking
identities, and getting combinatorial/normalization factors wrong. This
catalog documents each observed error class with a detection strategy.

Args:
  - domain (string, optional): substring filter on domain area. Known domains:
    ${DOMAINS.join(" | ")}
  - limit (number): maximum entries to return (default 104 = all, max 150).

Returns JSON with each entry's id, name, domain, and a one-line description.
Fetch full detail (detection strategy + worked example) with
physics_get_error_class(id).

Examples:
  - Use when: browsing the full catalog before starting a rigorous physics derivation
  - Use when: domain="Field theory" -> filters to the second-quantization/gauge/topology entries
  - Don't use when: you have a specific calculation in mind (use physics_check_computation_description instead)`,
      inputSchema: ListErrorClassesInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ domain, limit }: ListErrorClassesInput) => {
      let entries = ERROR_CATALOG;
      if (domain) {
        const needle = domain.toLowerCase();
        entries = entries.filter((e) => e.domain.toLowerCase().includes(needle));
      }
      const items = entries.slice(0, limit).map((e) => ({
        id: e.id,
        name: e.name,
        domain: e.domain,
        description: e.description,
      }));
      const output = { schema_version: "1.0.0", total: ERROR_CATALOG.length, count: items.length, error_classes: items };
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_get_error_class",
    {
      title: "Get LLM Physics Error Class Detail",
      description: `Fetch full detail for one LLM physics error class by ID: description,
detection strategy, and a worked example of the error in action.

Args:
  - id (number): error class ID, 1-104, from physics_list_error_classes.

Returns JSON with the full description, the concrete detection strategy
(the actual check to run — e.g. specific identities, symmetry checks, or
numeric spot-checks), and one worked example showing the error and the
correct result.

Examples:
  - Use when: id=15 -> "Dimensional analysis failures" with detection strategy and example
  - Don't use when: the ID is unknown (call physics_list_error_classes or
    physics_check_computation_description first)`,
      inputSchema: GetErrorClassInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }: GetErrorClassInput) => {
      const entry = ERROR_BY_ID.get(id);
      if (!entry) {
        return {
          content: [
            { type: "text", text: `Error: no error class with id ${id}. Valid range is 1-${ERROR_CATALOG.length}.` },
          ],
        };
      }
      const output = {
        schema_version: "1.0.0",
        ...entry,
        ...(entry.detection_strategy === undefined
          ? {
              note:
                "Detection strategy and worked example are not bundled in this deployment (kept lightweight " +
                "for hosting). Self-host the complete server from its source for full detail on every entry — see the project README.",
            }
          : {}),
      };
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_check_computation_description",
    {
      title: "Flag Likely LLM Error Classes For A Computation",
      description: `Given a free-text description of a physics calculation, return the catalogued
LLM error classes most likely to apply — a targeted pre-flight checklist
before trusting the result.

This is a keyword-relevance match against the 104-class catalog, not a
verifier of your actual work: it surfaces which known failure modes are
worth actively checking for, given what the calculation involves.

Args:
  - description (string): free-text description of the calculation, e.g.
    "computing Clebsch-Gordan coefficients for j=2 angular momentum coupling"
    or "Matsubara Green's function analytic continuation to real time".
  - limit (number): maximum candidate error classes to return (default 8, max 30).

Returns JSON with the matched error classes ranked by relevance, each with id,
name, description, and detection strategy so you can check your work against
each one directly.

Examples:
  - Use when: about to trust an LLM-generated derivation and want to know what to double-check
  - Use when: description mentions "Feynman diagrams at two loops" -> surfaces diagram-topology-miscounting
  - Don't use when: you already know the specific error class (use physics_get_error_class by id)`,
      inputSchema: CheckComputationInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ description, limit }: CheckComputationInput) => {
      const queryTokens = tokenize(description);
      const scored = ERROR_CATALOG.map((e) => ({ entry: e, score: scoreError(e, queryTokens) }))
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      const results = scored.map((s) => ({
        id: s.entry.id,
        name: s.entry.name,
        description: s.entry.description,
        detection_strategy: s.entry.detection_strategy,
        score: s.score,
      }));
      const output = { schema_version: "1.0.0", description, count: results.length, likely_error_classes: results };
      if (results.length === 0) {
        return {
          content: [
            {
              type: "text",
              text:
                "No specific catalog matches for this description. Consider physics_list_error_classes " +
                "to browse the full 104-entry catalog, or physics_dimensional_check / physics_symmetry_check " +
                "as general-purpose structural checks.",
            },
          ],
          structuredContent: output,
        };
      }
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );
}
