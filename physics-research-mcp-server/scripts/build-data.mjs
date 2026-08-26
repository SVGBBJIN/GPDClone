#!/usr/bin/env node
/**
 * One-time data extraction: pulls the reusable, self-contained physics
 * reference content out of the GPD source tree (research protocols and the
 * LLM physics error catalog) and compiles it into static JSON bundled with
 * this standalone MCP server. This script is a dev-time tool only — the
 * server never reads from the GPD source tree at runtime, so it deploys
 * anywhere (including serverless) with no dependency on the GPD repo.
 *
 * Usage: node scripts/build-data.mjs [path-to-gpdclone-repo-root]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", "src", "data");

const repoRoot = process.argv[2] || path.join(__dirname, "..", "..");
const protocolsDir = path.join(repoRoot, "src", "gpd", "specs", "references", "protocols");
const errorsDir = path.join(repoRoot, "src", "gpd", "specs", "references", "verification", "errors");
const agentsDir = path.join(repoRoot, "src", "gpd", "agents");

function stripFrontmatter(text) {
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---", 4);
    if (end !== -1) {
      return text.slice(end + 4).replace(/^\s+/, "");
    }
  }
  return text;
}

function titleFromMarkdown(body) {
  const match = body.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : null;
}

function firstParagraph(body) {
  const withoutTitle = body.replace(/^#\s+.+$/m, "").trim();
  const para = withoutTitle.split(/\n\s*\n/)[0] || "";
  return para.replace(/\s+/g, " ").trim();
}

function slugify(filename) {
  return filename.replace(/\.md$/, "");
}

function humanizeSlug(slug) {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// ─── Protocols ────────────────────────────────────────────────────────────
function buildProtocols() {
  const files = fs.readdirSync(protocolsDir).filter((f) => f.endsWith(".md"));
  const protocols = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(protocolsDir, file), "utf-8");
    const body = stripFrontmatter(raw);
    const slug = slugify(file);
    const title = titleFromMarkdown(body) || humanizeSlug(slug);
    const summary = firstParagraph(body).slice(0, 400);
    protocols.push({ slug, title, summary, content: body.trim() });
  }
  protocols.sort((a, b) => a.slug.localeCompare(b.slug));
  return protocols;
}

// ─── LLM Physics Error Catalog ────────────────────────────────────────────
// Source files use a consistent pipe-table format:
// | # | Error Class | Description | Detection Strategy | Example |
const ERROR_SOURCE_FILES = [
  { file: "llm-errors-core.md", domain: "Core (CG coefficients, Green's functions, group theory, thermo)" },
  { file: "llm-errors-field-theory.md", domain: "Field theory & advanced (2nd quantization, gauge, topology)" },
  { file: "llm-errors-extended.md", domain: "Extended (numerical relativity, chemistry, plasma, computing)" },
  { file: "llm-errors-deep.md", domain: "Cross-domain (nuclear, astro, AMO, condensed matter, math phys)" },
];

function parsePipeRow(line) {
  // Split on unescaped pipes; table cells may contain literal "\|" which we
  // must not split on.
  const cells = [];
  let current = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && line[i + 1] === "|") {
      current += "|";
      i++;
      continue;
    }
    if (ch === "|") {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);
  // Leading/trailing empty cells come from the leading/trailing "|" in a
  // well-formed markdown table row.
  return cells.map((c) => c.trim()).filter((_, i, arr) => !(i === 0 && arr[0] === "") && true);
}

function cleanCell(cell) {
  return cell
    .replace(/\*\*(.+?)\*\*/g, "$1") // strip bold markers
    .trim();
}

function buildErrorCatalog() {
  const entries = [];
  for (const { file, domain } of ERROR_SOURCE_FILES) {
    const full = path.join(errorsDir, file);
    if (!fs.existsSync(full)) continue;
    const raw = fs.readFileSync(full, "utf-8");
    const lines = raw.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("|")) continue;
      if (/^\|\s*-+\s*\|/.test(trimmed)) continue; // separator row
      const cells = parsePipeRow(trimmed);
      // Expect: ["", "#", "Error Class", "Description", "Detection Strategy", "Example", ""]
      const dataCells = cells.filter((c) => c !== "");
      if (dataCells.length < 5) continue;
      const idRaw = dataCells[0];
      if (!/^\d+$/.test(idRaw)) continue; // skip header row ("# | Error Class | ...")
      const [idStr, name, description, detection, example] = dataCells;
      entries.push({
        id: Number(idStr),
        name: cleanCell(name),
        description: cleanCell(description),
        detection_strategy: cleanCell(detection),
        example: cleanCell(example),
        domain,
        source_file: file,
      });
    }
  }
  entries.sort((a, b) => a.id - b.id);
  return entries;
}

// ─── GPD Agent Roles ────────────────────────────────────────────────────────
// Source files are Markdown with a simple `key: value` YAML frontmatter block
// (no nested structures except a `role_kits:` list) followed by the agent's
// role prompt. Frontmatter is parsed field-by-field rather than with a full
// YAML parser since the shape is small and stable.

function parseAgentFrontmatter(raw) {
  if (!raw.startsWith("---\n")) return { fields: {}, body: raw };
  const end = raw.indexOf("\n---", 4);
  if (end === -1) return { fields: {}, body: raw };
  const frontmatter = raw.slice(4, end);
  const body = raw.slice(end + 4).replace(/^\s+/, "");

  const fields = {};
  const lines = frontmatter.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^([a-z_]+):\s*(.*)$/i);
    if (!match) continue;
    const [, key, rest] = match;
    if (rest.trim() === "") {
      // Possible following list block (e.g. `role_kits:\n  - foo\n  - bar`)
      const items = [];
      while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
        i++;
        items.push(lines[i].replace(/^\s*-\s+/, "").trim());
      }
      fields[key] = items;
    } else {
      fields[key] = rest.trim();
    }
  }
  return { fields, body: body.trim() };
}

function buildAgentRoles() {
  const files = fs.readdirSync(agentsDir).filter((f) => f.endsWith(".md"));
  const roles = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(agentsDir, file), "utf-8");
    const { fields, body } = parseAgentFrontmatter(raw);
    const slug = slugify(file);
    roles.push({
      slug,
      name: fields.name || slug,
      description: fields.description || "",
      role_family: fields.role_family || null,
      tools: typeof fields.tools === "string" ? fields.tools.split(",").map((t) => t.trim()) : [],
      prompt: body,
    });
  }
  roles.sort((a, b) => a.slug.localeCompare(b.slug));
  return roles;
}

function main() {
  if (!fs.existsSync(protocolsDir) || !fs.existsSync(errorsDir)) {
    console.error(`Could not find GPD reference data under: ${repoRoot}`);
    console.error(`Expected: ${protocolsDir}`);
    console.error(`Expected: ${errorsDir}`);
    process.exit(1);
  }
  if (!fs.existsSync(agentsDir)) {
    console.error(`Could not find GPD agents under: ${agentsDir}`);
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const protocols = buildProtocols();
  fs.writeFileSync(path.join(OUT_DIR, "protocols.json"), JSON.stringify(protocols, null, 2));
  console.log(`Wrote ${protocols.length} protocols -> src/data/protocols.json`);

  const errors = buildErrorCatalog();
  fs.writeFileSync(path.join(OUT_DIR, "error-catalog.json"), JSON.stringify(errors, null, 2));
  console.log(`Wrote ${errors.length} error-catalog entries -> src/data/error-catalog.json`);

  if (errors.length < 90) {
    console.warn(
      `WARNING: expected ~104 catalogued error classes, only parsed ${errors.length}. Check table format changes.`
    );
  }

  const agentRoles = buildAgentRoles();
  fs.writeFileSync(path.join(OUT_DIR, "agent-roles.json"), JSON.stringify(agentRoles, null, 2));
  console.log(`Wrote ${agentRoles.length} agent roles -> src/data/agent-roles.json`);
}

main();
