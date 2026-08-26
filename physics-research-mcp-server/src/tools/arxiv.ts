/**
 * arXiv search, wrapping arXiv's public Atom API directly (export.arxiv.org)
 * — no authentication required, no dependency on GPD's arxiv-mcp-server
 * bridge or its GCS/ar5iv caching layer. A lighter, standalone reimplementation
 * suitable for any MCP client.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ARXIV_API_BASE } from "../constants.js";

interface ArxivEntry {
  id: string;
  title: string;
  summary: string;
  authors: string[];
  published: string;
  updated: string;
  categories: string[];
  pdf_url: string | null;
  abs_url: string;
  comment: string | null;
  journal_ref: string | null;
  doi: string | null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  return match ? decodeXmlEntities(match[1]).trim() : null;
}

function extractAllTags(xml: string, tag: string): string[] {
  const matches = [...xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))];
  return matches.map((m) => decodeXmlEntities(m[1]).trim());
}

function extractAttr(xml: string, tag: string, attr: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*\\s${attr}="([^"]*)"[^>]*/?>`));
  return match ? decodeXmlEntities(match[1]) : null;
}

function parseEntry(entryXml: string): ArxivEntry {
  const rawId = extractTag(entryXml, "id") ?? "";
  const id = rawId.replace(/^https?:\/\/arxiv\.org\/abs\//, "");

  const authorBlocks = [...entryXml.matchAll(/<author>([\s\S]*?)<\/author>/g)];
  const authors = authorBlocks
    .map((block) => extractTag(block[1], "name"))
    .filter((name): name is string => Boolean(name));

  const categories = [...entryXml.matchAll(/<category[^>]*\sterm="([^"]*)"[^>]*\/?>/g)].map((m) => m[1]);

  let pdfUrl: string | null = null;
  const linkBlocks = [...entryXml.matchAll(/<link[^>]*\/?>/g)];
  for (const link of linkBlocks) {
    if (/title="pdf"/.test(link[0])) {
      const hrefMatch = link[0].match(/href="([^"]*)"/);
      if (hrefMatch) pdfUrl = hrefMatch[1];
    }
  }

  return {
    id,
    title: (extractTag(entryXml, "title") ?? "").replace(/\s+/g, " "),
    summary: (extractTag(entryXml, "summary") ?? "").replace(/\s+/g, " "),
    authors,
    published: extractTag(entryXml, "published") ?? "",
    updated: extractTag(entryXml, "updated") ?? "",
    categories,
    pdf_url: pdfUrl,
    abs_url: rawId || `https://arxiv.org/abs/${id}`,
    comment: extractTag(entryXml, "arxiv:comment"),
    journal_ref: extractTag(entryXml, "arxiv:journal_ref"),
    doi: extractTag(entryXml, "arxiv:doi"),
  };
}

async function fetchArxivFeed(params: URLSearchParams): Promise<{ entries: ArxivEntry[]; totalResults: number }> {
  const url = `${ARXIV_API_BASE}?${params.toString()}`;
  const response = await fetch(url, { headers: { "User-Agent": "physics-research-mcp-server/1.0" } });
  if (!response.ok) {
    throw new Error(`arXiv API request failed with status ${response.status}`);
  }
  const xml = await response.text();
  const totalResultsMatch = xml.match(/<opensearch:totalResults[^>]*>(\d+)<\/opensearch:totalResults>/);
  const totalResults = totalResultsMatch ? parseInt(totalResultsMatch[1], 10) : 0;
  const entryBlocks = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  const entries = entryBlocks.map((m) => parseEntry(m[1]));
  return { entries, totalResults };
}

function handleFetchError(error: unknown): string {
  if (error instanceof Error) {
    if (error.message.includes("status")) return `Error: ${error.message}`;
    if (error.name === "AbortError" || /timeout/i.test(error.message)) {
      return "Error: Request to arXiv timed out. Please try again.";
    }
    return `Error: ${error.message}`;
  }
  return `Error: unexpected error querying arXiv: ${String(error)}`;
}

// ─── arxiv_search ────────────────────────────────────────────────────────────

const SORT_VALUES = ["relevance", "lastUpdatedDate", "submittedDate"] as const;

const ArxivSearchInputSchema = z
  .object({
    query: z
      .string()
      .min(2)
      .max(300)
      .describe(
        "arXiv search query. Supports arXiv's field prefixes: ti: (title), au: (author), " +
          "abs: (abstract), cat: (category, e.g. cat:hep-th), all: (default, everything). " +
          'Combine with AND/OR/ANDNOT, e.g. "ti:crossing AND cat:hep-th".'
      ),
    max_results: z.number().int().min(1).max(50).default(10).describe("Maximum papers to return (max 50)."),
    sort_by: z.enum(SORT_VALUES).default("relevance").describe("Sort order for results."),
  })
  .strict();
type ArxivSearchInput = z.infer<typeof ArxivSearchInputSchema>;

// ─── arxiv_get_paper ─────────────────────────────────────────────────────────

const ArxivGetPaperInputSchema = z
  .object({
    arxiv_id: z
      .string()
      .min(3)
      .max(30)
      .describe("arXiv identifier, with or without version, e.g. '2401.12345' or '2401.12345v2' or 'hep-th/9711200'."),
  })
  .strict();
type ArxivGetPaperInput = z.infer<typeof ArxivGetPaperInputSchema>;

function formatEntrySummary(entry: ArxivEntry): string {
  const authorList = entry.authors.length > 3 ? `${entry.authors.slice(0, 3).join(", ")}, et al.` : entry.authors.join(", ");
  return [
    `## ${entry.title} (${entry.id})`,
    `**Authors**: ${authorList}`,
    `**Published**: ${entry.published.slice(0, 10)}${entry.updated !== entry.published ? ` (updated ${entry.updated.slice(0, 10)})` : ""}`,
    `**Categories**: ${entry.categories.join(", ")}`,
    entry.journal_ref ? `**Journal**: ${entry.journal_ref}` : null,
    entry.doi ? `**DOI**: ${entry.doi}` : null,
    `**Abstract**: ${entry.summary}`,
    `**Links**: ${entry.abs_url}${entry.pdf_url ? ` | PDF: ${entry.pdf_url}` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function registerArxivTools(server: McpServer): void {
  server.registerTool(
    "arxiv_search",
    {
      title: "Search arXiv",
      description: `Search arXiv's public paper database (export.arxiv.org — no authentication required).

Args:
  - query (string): search query. Supports field prefixes ti:/au:/abs:/cat:/all: and
    boolean AND/OR/ANDNOT, e.g. "ti:crossing AND cat:hep-th" or "au:Witten AND abs:holography".
  - max_results (number): maximum papers to return, 1-50 (default 10).
  - sort_by ('relevance' | 'lastUpdatedDate' | 'submittedDate'): result ordering (default relevance).

Returns JSON with each paper's arXiv ID, title, authors, abstract, categories,
publication/update dates, journal reference and DOI if published, and links
to the abstract page and PDF.

Examples:
  - Use when: "find recent papers on the numerical conformal bootstrap" -> query="numerical conformal bootstrap", sort_by="submittedDate"
  - Use when: "find Witten's papers on holography" -> query="au:Witten AND abs:holography"
  - Don't use when: you already have the exact arXiv ID (use arxiv_get_paper instead — faster and precise)

Error Handling:
  - Returns "Error: arXiv API request failed with status <code>" if arXiv's API is unavailable
  - Returns a no-results message (not an error) if the query matches nothing`,
      inputSchema: ArxivSearchInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ query, max_results, sort_by }: ArxivSearchInput) => {
      try {
        const params = new URLSearchParams({
          search_query: query,
          start: "0",
          max_results: String(max_results),
          sortBy: sort_by,
          sortOrder: "descending",
        });
        const { entries, totalResults } = await fetchArxivFeed(params);

        if (entries.length === 0) {
          return { content: [{ type: "text", text: `No arXiv papers found matching '${query}'.` }] };
        }

        const output = {
          schema_version: "1.0.0",
          query,
          total_results: totalResults,
          count: entries.length,
          papers: entries,
        };
        const text = [
          `# arXiv Search: '${query}'`,
          "",
          `Found ${totalResults} total matches, showing ${entries.length}`,
          "",
          ...entries.map(formatEntrySummary),
        ].join("\n\n");
        return { content: [{ type: "text", text }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: handleFetchError(error) }] };
      }
    }
  );

  server.registerTool(
    "arxiv_get_paper",
    {
      title: "Get arXiv Paper Metadata",
      description: `Fetch metadata for one specific arXiv paper by ID.

Args:
  - arxiv_id (string): arXiv identifier, with or without version suffix, e.g.
    "2401.12345", "2401.12345v2", or an old-style ID like "hep-th/9711200".

Returns the paper's title, authors, full abstract, categories, publication
and update dates, journal reference and DOI if published, and links to the
abstract page and PDF.

Examples:
  - Use when: you have a specific arXiv ID from a citation and need its abstract/metadata
  - Use when: arxiv_id="hep-th/9711200" -> returns Maldacena's AdS/CFT paper metadata
  - Don't use when: searching by topic/author (use arxiv_search instead)

Error Handling:
  - Returns "Error: no arXiv paper found for ID '<id>'" if the ID doesn't resolve`,
      inputSchema: ArxivGetPaperInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ arxiv_id }: ArxivGetPaperInput) => {
      try {
        const params = new URLSearchParams({ id_list: arxiv_id.trim() });
        const { entries } = await fetchArxivFeed(params);
        if (entries.length === 0) {
          return { content: [{ type: "text", text: `Error: no arXiv paper found for ID '${arxiv_id}'.` }] };
        }
        const entry = entries[0];
        const output = { schema_version: "1.0.0", paper: entry };
        return { content: [{ type: "text", text: formatEntrySummary(entry) }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: handleFetchError(error) }] };
      }
    }
  );
}
