/** Shared constants for the physics-research-mcp-server. */

/** Maximum characters returned in a single tool response before truncation. */
export const CHARACTER_LIMIT = 30_000;

/** arXiv's public Atom API — no authentication required. */
export const ARXIV_API_BASE = "http://export.arxiv.org/api/query";

/** Wolfram|Alpha Short Answers API — requires a free app ID from the user. */
export const WOLFRAM_ALPHA_API_BASE = "https://api.wolframalpha.com/v1/result";

export function truncate(text: string, limit: number = CHARACTER_LIMIT): { text: string; truncated: boolean } {
  if (text.length <= limit) {
    return { text, truncated: false };
  }
  return {
    text: text.slice(0, limit) + `\n\n[...truncated: response exceeded ${limit} characters]`,
    truncated: true,
  };
}
