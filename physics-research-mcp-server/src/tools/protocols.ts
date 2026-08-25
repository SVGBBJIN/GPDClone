/**
 * Physics research protocol library: 56 methodology write-ups (one per
 * subfield/technique — renormalization group, path integrals, tensor
 * networks, numerical relativity, etc.) bundled from GPD's reference corpus.
 * Each protocol documents the standard steps and checkpoints researchers use
 * so a calculation in that area isn't missing a standard sanity check.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import protocolsData from "../data/protocols.json" with { type: "json" };
import { CHARACTER_LIMIT, truncate } from "../constants.js";

interface Protocol {
  slug: string;
  title: string;
  summary: string;
  /** Absent on space-constrained deployments that ship summaries only — see README. */
  content?: string;
}

const PROTOCOLS = protocolsData as Protocol[];
const PROTOCOLS_BY_SLUG = new Map(PROTOCOLS.map((p) => [p.slug, p]));
const SLUGS = PROTOCOLS.map((p) => p.slug) as [string, ...string[]];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function scoreProtocol(protocol: Protocol, queryTokens: string[]): number {
  const titleTokens = tokenize(protocol.title);
  const slugTokens = tokenize(protocol.slug);
  const summaryTokens = tokenize(protocol.summary);
  let score = 0;
  for (const qt of queryTokens) {
    if (titleTokens.includes(qt)) score += 5;
    if (slugTokens.includes(qt)) score += 4;
    if (summaryTokens.includes(qt)) score += 1;
  }
  return score;
}

// ─── list_protocols ─────────────────────────────────────────────────────────

const ListProtocolsInputSchema = z
  .object({
    limit: z.number().int().min(1).max(200).default(100).describe("Maximum protocols to return."),
  })
  .strict();
type ListProtocolsInput = z.infer<typeof ListProtocolsInputSchema>;

// ─── get_protocol ───────────────────────────────────────────────────────────

const GetProtocolInputSchema = z
  .object({
    slug: z
      .enum(SLUGS)
      .describe("Protocol identifier, from physics_list_protocols (e.g. 'renormalization-group')."),
  })
  .strict();
type GetProtocolInput = z.infer<typeof GetProtocolInputSchema>;

// ─── search_protocols ───────────────────────────────────────────────────────

const SearchProtocolsInputSchema = z
  .object({
    query: z.string().min(2).max(200).describe("Free-text search, e.g. 'renormalization group flow' or 'lattice'."),
    limit: z.number().int().min(1).max(50).default(10).describe("Maximum matches to return."),
  })
  .strict();
type SearchProtocolsInput = z.infer<typeof SearchProtocolsInputSchema>;

export function registerProtocolTools(server: McpServer): void {
  server.registerTool(
    "physics_list_protocols",
    {
      title: "List Physics Research Protocols",
      description: `List all bundled physics research methodology protocols (${PROTOCOLS.length} total).

Each protocol documents the standard steps, checkpoints, and common pitfalls
for a specific research technique or subfield (e.g. renormalization group,
path integrals, tensor networks, numerical relativity, group theory).

Args:
  - limit (number): maximum protocols to return (default 100, max 200).

Returns JSON with each protocol's slug, title, and a one-line summary. Fetch
full content for one with physics_get_protocol(slug).

Examples:
  - Use when: browsing what methodology write-ups are available before picking one
  - Don't use when: you already know the protocol name (use physics_get_protocol directly)`,
      inputSchema: ListProtocolsInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit }: ListProtocolsInput) => {
      const items = PROTOCOLS.slice(0, limit).map((p) => ({ slug: p.slug, title: p.title, summary: p.summary }));
      const output = { schema_version: "1.0.0", total: PROTOCOLS.length, count: items.length, protocols: items };
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_get_protocol",
    {
      title: "Get A Physics Research Protocol",
      description: `Fetch the full text of one physics research protocol by slug.

Args:
  - slug (string): the protocol identifier from physics_list_protocols, e.g.
    "renormalization-group", "path-integrals", "tensor-networks".

Returns the protocol's full markdown content: standard steps, checkpoints,
and known pitfalls for that research technique.

Examples:
  - Use when: about to do a calculation in an unfamiliar technique and want the standard checklist
  - Use when: slug="dimensional-analysis" -> returns the full dimensional-analysis protocol
  - Don't use when: the slug is unknown (call physics_list_protocols or physics_search_protocols first)`,
      inputSchema: GetProtocolInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ slug }: GetProtocolInput) => {
      const protocol = PROTOCOLS_BY_SLUG.get(slug);
      if (!protocol) {
        return {
          content: [
            {
              type: "text",
              text: `Error: no protocol with slug '${slug}'. Call physics_list_protocols to see valid slugs.`,
            },
          ],
        };
      }
      if (protocol.content === undefined) {
        const output = {
          schema_version: "1.0.0",
          slug: protocol.slug,
          title: protocol.title,
          summary_only: true,
          summary: protocol.summary,
          note:
            "Full protocol text is not bundled in this deployment (kept lightweight for hosting). " +
            "Self-host the complete server from its source to get full text for all protocols — see the project README.",
        };
        return {
          content: [
            { type: "text", text: `${output.title}\n\n${output.summary}\n\n${output.note}` },
          ],
          structuredContent: output,
        };
      }
      const { text, truncated } = truncate(protocol.content, CHARACTER_LIMIT);
      const output = { schema_version: "1.0.0", slug: protocol.slug, title: protocol.title, truncated, content: text };
      return { content: [{ type: "text", text: output.content }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_search_protocols",
    {
      title: "Search Physics Research Protocols",
      description: `Keyword-search across all bundled physics research protocols by title and summary.

Args:
  - query (string): free-text search terms, e.g. "renormalization group flow" or "lattice gauge".
  - limit (number): maximum matches to return (default 10, max 50).

Returns JSON with matching protocols ranked by relevance (title/slug matches
score higher than summary matches), each with slug, title, summary, and
match score. Fetch full content with physics_get_protocol(slug).

Examples:
  - Use when: you know roughly what you need but not the exact protocol slug
  - Use when: query="how to check a symmetry is preserved" -> surfaces symmetry-analysis, group-theory
  - Don't use when: you already know the exact slug (use physics_get_protocol directly)`,
      inputSchema: SearchProtocolsInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ query, limit }: SearchProtocolsInput) => {
      const queryTokens = tokenize(query);
      const scored = PROTOCOLS.map((p) => ({ protocol: p, score: scoreProtocol(p, queryTokens) }))
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      const results = scored.map((s) => ({
        slug: s.protocol.slug,
        title: s.protocol.title,
        summary: s.protocol.summary,
        score: s.score,
      }));
      const output = { schema_version: "1.0.0", query, count: results.length, results };
      if (results.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No protocols matched '${query}'. Try physics_list_protocols to browse all ${PROTOCOLS.length}.`,
            },
          ],
          structuredContent: output,
        };
      }
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );
}
