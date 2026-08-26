/**
 * Structural physics-verification tools, ported from GPD's
 * gpd-mcp-verification server (dimensional_check, limiting_case_check,
 * symmetry_check). These are stateless structural checks — they don't run a
 * CAS, they verify that dimensional bookkeeping is internally consistent and
 * that limit/symmetry analysis has been explicitly documented, and they
 * point back at the specific mismatch or missing case.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const SCHEMA_VERSION = "1.0.0";

// ─── Dimensional check ─────────────────────────────────────────────────────

const BASE_DIMS = ["M", "L", "T", "Q", "Theta"] as const;
type DimKey = (typeof BASE_DIMS)[number];
const DIM_PATTERN = /\[(M|L|T|Q|Theta)\](?:\^([+-]?\d+))?/g;

function parseDimensions(expr: string): Record<DimKey, number> {
  const dims: Record<DimKey, number> = { M: 0, L: 0, T: 0, Q: 0, Theta: 0 };
  for (const match of expr.matchAll(DIM_PATTERN)) {
    const dim = match[1] as DimKey;
    const power = match[2] ? parseInt(match[2], 10) : 1;
    dims[dim] += power;
  }
  return dims;
}

function dimsEqual(a: Record<DimKey, number>, b: Record<DimKey, number>): boolean {
  return BASE_DIMS.every((k) => (a[k] ?? 0) === (b[k] ?? 0));
}

function nonZeroDims(dims: Record<DimKey, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of BASE_DIMS) if (dims[k] !== 0) out[k] = dims[k];
  return out;
}

const DimensionalCheckInputSchema = z
  .object({
    expressions: z
      .array(z.string().min(1))
      .min(1)
      .max(50)
      .describe(
        'Equations in the form "LHS = RHS", with dimensions annotated using [M][L][T][Q][Theta] ' +
          'notation and integer exponents written as ^n, e.g. "[M][L]^2[T]^-2 = [M][L]^2[T]^-2" ' +
          "(both sides = energy). Mass=[M], length=[L], time=[T], charge=[Q], temperature=[Theta]."
      ),
  })
  .strict();
type DimensionalCheckInput = z.infer<typeof DimensionalCheckInputSchema>;

function dimensionalCheckInner(expressions: string[]) {
  const results = expressions.map((expr) => {
    if (!expr.includes("=")) {
      return { expression: expr, valid: false, error: "Expression must contain '=' to compare dimensions" };
    }
    const eqIndex = expr.indexOf("=");
    const lhsStr = expr.slice(0, eqIndex).trim();
    const rhsStr = expr.slice(eqIndex + 1).trim();
    const lhsDims = parseDimensions(lhsStr);
    const rhsDims = parseDimensions(rhsStr);
    const noAnnotations = BASE_DIMS.every((k) => lhsDims[k] === 0) && BASE_DIMS.every((k) => rhsDims[k] === 0);
    const match = dimsEqual(lhsDims, rhsDims);

    const result: Record<string, unknown> = {
      expression: expr,
      valid: match && !noAnnotations,
      no_dimensions_found: noAnnotations,
      lhs_dimensions: nonZeroDims(lhsDims),
      rhs_dimensions: nonZeroDims(rhsDims),
    };
    if (noAnnotations) {
      result.note = "No dimension annotations found — cannot verify";
    } else if (!match) {
      const mismatches: Record<string, { lhs: number; rhs: number; diff: number }> = {};
      for (const dim of BASE_DIMS) {
        const lv = lhsDims[dim];
        const rv = rhsDims[dim];
        if (lv !== rv) mismatches[dim] = { lhs: lv, rhs: rv, diff: lv - rv };
      }
      result.mismatches = mismatches;
    }
    return result;
  });

  const allValid = results.length > 0 && results.every((r) => r.valid === true);
  return { schema_version: SCHEMA_VERSION, all_consistent: allValid, checked_count: results.length, results };
}

// ─── Limiting-case check ───────────────────────────────────────────────────

const LimitingCaseCheckInputSchema = z
  .object({
    expression: z.string().min(1).describe("The general expression being checked, as free text (LaTeX or plain)."),
    limits: z
      .record(z.string().min(1))
      .describe(
        'Maps a limit description to the expected reduced result, e.g. ' +
          '{"hbar -> 0": "classical Hamilton-Jacobi", "c -> infinity": "non-relativistic Schrodinger"}.'
      ),
  })
  .strict();
type LimitingCaseCheckInput = z.infer<typeof LimitingCaseCheckInputSchema>;

const STANDARD_LIMITS: Record<string, string> = {
  classical: "hbar -> 0",
  "non-relativistic": "v/c -> 0 or c -> infinity",
  "weak-coupling": "g -> 0",
  "high-temperature": "T -> infinity",
  "low-temperature": "T -> 0",
  continuum: "a -> 0 (lattice spacing)",
  thermodynamic: "N -> infinity",
  "flat-space": "R_{mu nu} -> 0",
};

function limitingCaseInner(expression: string, limits: Record<string, string>) {
  const results = Object.entries(limits).map(([limitDesc, expectedResult]) => {
    let limitType: string | null = null;
    for (const [stype, sdesc] of Object.entries(STANDARD_LIMITS)) {
      if (limitDesc.toLowerCase().includes(stype) || limitDesc.toLowerCase().includes(sdesc.toLowerCase())) {
        limitType = stype;
        break;
      }
    }
    return {
      limit: limitDesc,
      expected: expectedResult,
      limit_type: limitType,
      status: "documented",
      guidance:
        `Verify: apply limit '${limitDesc}' to the expression. Result should reduce to: ${expectedResult}. ` +
        "Use a CAS (e.g. SymPy limit()/series) or explicit series expansion for a rigorous check — " +
        "this tool only confirms the limit analysis has been documented, not that it is correct.",
    };
  });

  const suggestions: string[] = [];
  const exprLower = expression.toLowerCase();
  const limitKeys = Object.keys(limits);
  if ((exprLower.includes("hbar") || exprLower.includes("\\hbar")) && !limitKeys.some((k) => /classical|hbar/i.test(k))) {
    suggestions.push("Consider checking classical limit (hbar -> 0)");
  }
  if (
    ["gamma", "lorentz", "relativistic", "c^2"].some((kw) => exprLower.includes(kw)) &&
    !limitKeys.some((k) => /non-rel|c ->/i.test(k))
  ) {
    suggestions.push("Consider checking non-relativistic limit (c -> infinity)");
  }
  if (
    ["coupling", "alpha", "g^2", "perturbat"].some((kw) => exprLower.includes(kw)) &&
    !limitKeys.some((k) => /weak|g ->/i.test(k))
  ) {
    suggestions.push("Consider checking weak-coupling limit (g -> 0)");
  }

  return {
    schema_version: SCHEMA_VERSION,
    expression_length: expression.length,
    limits_checked: results.length,
    results,
    suggestions,
  };
}

// ─── Symmetry check ─────────────────────────────────────────────────────────

const SymmetryCheckInputSchema = z
  .object({
    expression: z.string().min(1).describe("The expression to check, as free text (LaTeX or plain)."),
    symmetries: z
      .array(z.string().min(1))
      .min(1)
      .max(30)
      .describe('Symmetries to verify, e.g. ["Lorentz invariance", "gauge invariance", "parity"].'),
  })
  .strict();
type SymmetryCheckInput = z.infer<typeof SymmetryCheckInputSchema>;

const SYMMETRY_STRATEGIES: Record<string, string> = {
  lorentz: "Express result in manifestly covariant form (4-vectors, invariants s,t,u)",
  gauge: "Compute same observable in two different gauges; results must agree",
  parity: "Apply x -> -x and check even/odd behavior matches expectation",
  "time-reversal": "Apply t -> -t and check behavior",
  cpt: "Apply combined C, P, T transformation; must be invariant in local QFT",
  conformal: "Check power-law behavior at critical points; verify Ward identities",
  chiral: "Check left-right decomposition; verify axial current conservation/anomaly",
  rotational: "Express in spherical harmonics or check angular momentum conservation",
  translational: "Verify momentum conservation / spatial homogeneity",
  scale: "Check dimensionless ratios are scale-independent",
  "particle-exchange": "Verify bosonic (symmetric) or fermionic (antisymmetric) behavior",
  "charge-conjugation": "Check particle <-> antiparticle symmetry",
  "su(3)": "Verify color singlet nature of observables",
  "su(2)": "Verify isospin quantum numbers",
  "u(1)": "Verify charge conservation",
};

function normalizeSymmetryKey(s: string): string {
  return s.toLowerCase().replace(/[\s\-_]/g, "");
}

function symmetryCheckInner(expression: string, symmetries: string[]) {
  const results = symmetries.map((sym) => {
    const symNorm = normalizeSymmetryKey(sym);
    let strategy: string | null = null;
    let matchedType: string | null = null;
    for (const [key, strat] of Object.entries(SYMMETRY_STRATEGIES)) {
      const keyClean = normalizeSymmetryKey(key);
      if (keyClean === symNorm) {
        strategy = strat;
        matchedType = key;
        break;
      }
      if (symNorm.length >= 3 && (keyClean.includes(symNorm) || symNorm.includes(keyClean))) {
        strategy = strat;
        matchedType = key;
        break;
      }
    }
    return {
      symmetry: sym,
      matched_type: matchedType,
      strategy: strategy ?? `Apply ${sym} transformation to expression and verify expected behavior`,
      status: "requires_verification",
    };
  });

  return {
    schema_version: SCHEMA_VERSION,
    expression_length: expression.length,
    symmetries_checked: results.length,
    results,
  };
}

// ─── Registration ──────────────────────────────────────────────────────────

export function registerVerificationTools(server: McpServer): void {
  server.registerTool(
    "physics_dimensional_check",
    {
      title: "Dimensional Consistency Check",
      description: `Verify dimensional consistency of one or more physics equations.

Each expression must be in the form "LHS = RHS" with dimensions annotated using
[M][L][T][Q][Theta] bracket notation and integer exponents written as ^n (e.g.
"[M][L]^2[T]^-2 = [M][L]^2[T]^-2" checks that both sides have dimensions of energy).

Args:
  - expressions (string[]): 1-50 dimension-annotated equations to check.

Returns JSON with, per expression: whether both sides balance (valid), the
parsed dimension vector for each side, and — when they don't match — exactly
which base dimension differs and by how much.

Examples:
  - Use when: verifying a derived formula is dimensionally sane before trusting it
  - Use when: "[M][L]^2[T]^-2 = [M][L]^2[T]^-3" -> reports a mismatch in [T] (energy vs power)
  - Don't use when: you need the actual numeric/symbolic derivation checked (use a CAS for that)`,
      inputSchema: DimensionalCheckInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ expressions }: DimensionalCheckInput) => {
      const output = dimensionalCheckInner(expressions);
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_limiting_case_check",
    {
      title: "Limiting-Case Documentation Check",
      description: `Check that limiting-case analysis for an expression has been explicitly documented,
and get standard-limit suggestions you may have missed.

This is a STRUCTURAL check, not a mathematical proof: it confirms each named
limit has an expected result attached and flags common limits (classical
hbar->0, non-relativistic c->infinity, weak-coupling g->0) that the
expression's content suggests you should also check. The actual mathematical
verification of each limit should be done with a CAS (e.g. SymPy limit() or
series expansion).

Args:
  - expression (string): the general expression being checked (LaTeX or plain text)
  - limits (object): maps a limit description to its expected reduced result,
    e.g. {"hbar -> 0": "classical Hamilton-Jacobi action", "c -> infinity": "Schrodinger equation"}

Returns JSON with one documented-status entry per limit plus a list of
suggested additional standard limits inferred from the expression's content.`,
      inputSchema: LimitingCaseCheckInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ expression, limits }: LimitingCaseCheckInput) => {
      const output = limitingCaseInner(expression, limits);
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );

  server.registerTool(
    "physics_symmetry_check",
    {
      title: "Symmetry Verification Strategy Lookup",
      description: `Look up the standard verification strategy for each symmetry an expression is
claimed to respect (Lorentz, gauge, parity, time-reversal, CPT, conformal,
chiral, rotational, translational, scale, particle-exchange,
charge-conjugation, SU(3), SU(2), U(1)).

This is a STRUCTURAL lookup, not a proof that the expression actually has the
symmetry: it returns the concrete check a physicist would run (e.g. "compute
the same observable in two gauges; results must agree" for gauge invariance)
so you know exactly how to verify it yourself or with a CAS.

Args:
  - expression (string): the expression being checked (LaTeX or plain text)
  - symmetries (string[]): 1-30 symmetry names to look up, e.g.
    ["Lorentz invariance", "gauge invariance", "parity"]

Returns JSON with, per symmetry: the matched canonical symmetry type (if
recognized) and the concrete strategy to verify it.`,
      inputSchema: SymmetryCheckInputSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ expression, symmetries }: SymmetryCheckInput) => {
      const output = symmetryCheckInner(expression, symmetries);
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output };
    }
  );
}
