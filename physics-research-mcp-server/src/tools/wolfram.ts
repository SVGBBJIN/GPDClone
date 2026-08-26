/**
 * Optional Wolfram|Alpha short-answer bridge. Wolfram Alpha requires a free
 * personal AppID (https://developer.wolframalpha.com/access), so this tool
 * degrades gracefully with setup instructions when WOLFRAM_APP_ID isn't
 * configured, rather than failing every other tool in the server.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WOLFRAM_ALPHA_API_BASE } from "../constants.js";

const WolframQueryInputSchema = z
  .object({
    query: z
      .string()
      .min(1)
      .max(500)
      .describe('Natural-language or math query, e.g. "integrate x^2 sin(x) dx" or "mass of the sun in kg".'),
  })
  .strict();
type WolframQueryInput = z.infer<typeof WolframQueryInputSchema>;

const SETUP_INSTRUCTIONS =
  "Wolfram|Alpha is not configured on this server. To enable it: (1) get a free AppID at " +
  "https://developer.wolframalpha.com/access, (2) set the WOLFRAM_APP_ID environment variable " +
  "on the server deployment, (3) redeploy. All other tools in this server work without this.";

export function registerWolframTools(server: McpServer): void {
  server.registerTool(
    "wolfram_alpha_query",
    {
      title: "Wolfram|Alpha Short-Answer Query",
      description: `Get a short computed answer from Wolfram|Alpha for a math, physics, unit-conversion,
or factual query. Requires the server operator to have configured a free
Wolfram|Alpha AppID (WOLFRAM_APP_ID environment variable) — if not configured,
this tool returns setup instructions instead of an error.

Args:
  - query (string): natural-language or math query, e.g. "integrate x^2 sin(x) dx",
    "solve x^2 + 3x - 4 = 0", "speed of light in miles per hour", "half-life of carbon-14".

Returns the plain-text short answer Wolfram|Alpha computes for the query.

Examples:
  - Use when: you need a quick symbolic/numeric result and don't have code execution available
  - Use when: query="convert 5 eV to joules" -> returns the numeric conversion
  - Don't use when: the query requires physics domain knowledge/verification strategy (use the
    physics_* tools instead) rather than raw computation`,
      inputSchema: WolframQueryInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ query }: WolframQueryInput) => {
      const appId = process.env.WOLFRAM_APP_ID;
      if (!appId) {
        return { content: [{ type: "text", text: SETUP_INSTRUCTIONS }] };
      }
      try {
        const params = new URLSearchParams({ appid: appId, i: query, units: "metric" });
        const response = await fetch(`${WOLFRAM_ALPHA_API_BASE}?${params.toString()}`);
        if (response.status === 501) {
          return { content: [{ type: "text", text: `Wolfram|Alpha could not compute an answer for '${query}'.` }] };
        }
        if (!response.ok) {
          return { content: [{ type: "text", text: `Error: Wolfram|Alpha API request failed with status ${response.status}.` }] };
        }
        const answer = await response.text();
        const output = { schema_version: "1.0.0", query, answer };
        return { content: [{ type: "text", text: answer }], structuredContent: output };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error: unexpected error querying Wolfram|Alpha: ${message}` }] };
      }
    }
  );
}
