/**
 * Physics notation/sign-convention tools: recommended per-subfield defaults
 * and a stateless checker/differ for a proposed convention set. Adapted from
 * GPD's gpd-mcp-conventions server, with the project-lock-file persistence
 * layer removed — the caller passes conventions directly as a plain object,
 * so these tools work with no project state at all.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CONVENTION_LABELS,
  CONVENTION_OPTIONS,
  KEY_ALIASES,
  KNOWN_CONVENTIONS,
  SUBFIELD_DEFAULTS,
  SUBFIELD_DOMAINS,
  VALUE_ALIASES,
} from "../data/conventions.js";

function resolveKey(rawKey: string): { canonical: string | null; isCustom: boolean } {
  const key = rawKey.trim();
  if (key.startsWith("custom:") && key.length > "custom:".length) {
    return { canonical: key, isCustom: true };
  }
  if (KNOWN_CONVENTIONS.includes(key)) {
    return { canonical: key, isCustom: false };
  }
  if (KEY_ALIASES[key]) {
    return { canonical: KEY_ALIASES[key], isCustom: false };
  }
  return { canonical: null, isCustom: false };
}

function canonicalizeValue(key: string, value: string): string {
  const aliasMap = VALUE_ALIASES[key];
  if (aliasMap && aliasMap[value]) return aliasMap[value];
  return value;
}

const ConventionRecordSchema = z
  .record(z.string().min(1))
  .describe(
    "Convention key/value pairs. Keys may be a canonical field name (e.g. metric_signature), " +
      "a short alias (e.g. metric), or a custom:<slug> key for anything outside the 18 standard fields."
  );

// ─── get_subfield_defaults ─────────────────────────────────────────────────

const SubfieldDefaultsInputSchema = z
  .object({
    domain: z
      .enum(SUBFIELD_DOMAINS as [string, ...string[]])
      .describe(`Physics subfield. One of: ${SUBFIELD_DOMAINS.join(", ")}`),
  })
  .strict();
type SubfieldDefaultsInput = z.infer<typeof SubfieldDefaultsInputSchema>;

// ─── check_conventions ──────────────────────────────────────────────────────

const CheckConventionsInputSchema = z
  .object({
    conventions: ConventionRecordSchema,
  })
  .strict();
type CheckConventionsInput = z.infer<typeof CheckConventionsInputSchema>;

function checkConventionsInner(conventions: Record<string, string>) {
  const resolved: Record<string, { value: string; canonical_key: string }> = {};
  const unknownKeys: string[] = [];
  const nonStandardValues: { key: string; value: string; standard_options: string[] }[] = [];
  const duplicateAliases: { alias_key: string; canonical_key: string }[] = [];

  for (const [rawKey, rawValue] of Object.entries(conventions)) {
    const { canonical, isCustom } = resolveKey(rawKey);
    if (canonical === null) {
      unknownKeys.push(rawKey);
      continue;
    }
    if (canonical !== rawKey && !isCustom) {
      duplicateAliases.push({ alias_key: rawKey, canonical_key: canonical });
    }
    const value = canonicalizeValue(canonical, rawValue.trim());
    resolved[canonical] = { value, canonical_key: canonical };

    if (!isCustom) {
      const options = CONVENTION_OPTIONS[canonical];
      if (options && !options.includes(value)) {
        nonStandardValues.push({ key: canonical, value, standard_options: options });
      }
    }
  }

  return {
    schema_version: "1.0.0",
    field_count: Object.keys(resolved).length,
    resolved_conventions: resolved,
    unknown_keys: unknownKeys,
    non_standard_values: nonStandardValues,
    aliases_used: duplicateAliases,
    is_clean: unknownKeys.length === 0 && nonStandardValues.length === 0,
  };
}

// ─── diff_conventions ───────────────────────────────────────────────────────

const DiffConventionsInputSchema = z
  .object({
    conventions_a: ConventionRecordSchema,
    conventions_b: ConventionRecordSchema,
  })
  .strict();
type DiffConventionsInput = z.infer<typeof DiffConventionsInputSchema>;

function normalizeLock(conventions: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(conventions)) {
    const { canonical } = resolveKey(rawKey);
    const key = canonical ?? rawKey.trim();
    out[key] = canonicalizeValue(key, rawValue.trim());
  }
  return out;
}

function diffConventionsInner(a: Record<string, string>, b: Record<string, string>) {
  const normA = normalizeLock(a);
  const normB = normalizeLock(b);
  const allKeys = new Set([...Object.keys(normA), ...Object.keys(normB)]);
  const differences: { key: string; a: string | null; b: string | null }[] = [];
  const agreements: { key: string; value: string }[] = [];

  for (const key of allKeys) {
    const va = normA[key] ?? null;
    const vb = normB[key] ?? null;
    if (va === vb) {
      if (va !== null) agreements.push({ key, value: va });
    } else {
      differences.push({ key, a: va, b: vb });
    }
  }

  return {
    schema_version: "1.0.0",
    identical: differences.length === 0,
    differences,
    agreements,
  };
}

// ─── Registration ───────────────────────────────────────────────────────────

export function registerConventionTools(server: McpServer): void {
  server.registerTool(
    "physics_subfield_conventions",
    {
      title: "Recommended Conventions For A Physics Subfield",
      description: `Return the recommended default notation/sign conventions for a physics subfield.

Covers the 18 canonical convention fields physicists most often need to pin
down before a calculation (metric signature, Fourier convention, natural
units, gauge choice, index positioning, Levi-Civita sign, etc.) across 14
subfields: ${SUBFIELD_DOMAINS.join(", ")}.

Args:
  - domain (string): one of the 14 subfield keys above.

Returns JSON with the recommended key/value defaults for that subfield (not
every field applies to every subfield, so the returned object may only cover
a subset of the 18 canonical fields) plus the full label and standard-option
reference for every canonical field.

Examples:
  - Use when: starting a QFT calculation and want a sane starting convention lock -> domain="qft"
  - Use when: checking what "index_positioning" options exist -> read the returned all_fields_reference
  - Don't use when: you already have a convention set and want to validate it (use physics_check_conventions)`,
      inputSchema: SubfieldDefaultsInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ domain }: SubfieldDefaultsInput) => {
      const defaults = SUBFIELD_DEFAULTS[domain];
      const output = {
        schema_version: "1.0.0",
        domain,
        recommended_defaults: defaults,
        all_fields_reference: KNOWN_CONVENTIONS.map((key) => ({
          key,
          label: CONVENTION_LABELS[key],
          standard_options: CONVENTION_OPTIONS[key] ?? [],
        })),
      };
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_check_conventions",
    {
      title: "Validate A Set Of Physics Conventions",
      description: `Validate a proposed set of physics notation/sign conventions.

Resolves short aliases (e.g. "metric" -> "metric_signature") and known
notation variants (e.g. "(+,-,-,-)" -> "mostly-minus") to canonical form,
flags any key that isn't one of the 18 canonical fields or a custom:<slug>
key, and flags any value that isn't one of the standard preset options for
its field (a warning, not necessarily wrong — physics has more valid
spellings than the standard preset menu).

Args:
  - conventions (object): key/value convention pairs to validate. Keys may be
    canonical names, short aliases, or custom:<slug> for non-standard fields.

Returns JSON with the resolved canonical form, any unknown keys, any
non-standard values (with the standard options for that field), and an
overall is_clean flag.

Examples:
  - Use when: checking a convention set before locking it in for a project
  - Use when: {"metric": "(+,-,-,-)", "units": "natural"} -> resolves metric to metric_signature=mostly-minus
  - Don't use when: comparing two convention sets against each other (use physics_diff_conventions)`,
      inputSchema: CheckConventionsInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ conventions }: CheckConventionsInput) => {
      const output = checkConventionsInner(conventions);
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_diff_conventions",
    {
      title: "Diff Two Sets Of Physics Conventions",
      description: `Compare two sets of physics notation/sign conventions and report every field
where they disagree, after resolving aliases and known notation variants to
canonical form.

Args:
  - conventions_a (object): first convention set (key/value pairs)
  - conventions_b (object): second convention set (key/value pairs)

Returns JSON listing fields present in only one set, or with different
values in each, plus the fields both sets agree on.

Examples:
  - Use when: reconciling notation between two papers/sources before combining results
  - Use when: checking a collaborator's convention set matches your own
  - Don't use when: validating one convention set in isolation (use physics_check_conventions)`,
      inputSchema: DiffConventionsInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ conventions_a, conventions_b }: DiffConventionsInput) => {
      const output = diffConventionsInner(conventions_a, conventions_b);
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );
}
