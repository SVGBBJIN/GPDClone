#!/usr/bin/env node
/**
 * Local runner for physics-research-mcp-server.
 *
 * Two transports, selected by TRANSPORT env var (default stdio):
 *   TRANSPORT=stdio  -> for local MCP clients (desktop apps, IDE integrations, MCP Inspector)
 *   TRANSPORT=http   -> Streamable HTTP on $PORT (default 3000), for testing the
 *                       same code path used by the Vercel deployment (api/mcp.ts)
 */

import express from "express";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer, SERVER_NAME } from "./index.js";

async function runStdio(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`${SERVER_NAME} running via stdio`);
}

async function runHttp(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.post("/mcp", async (req, res) => {
    // Stateless mode: a fresh server + transport per request avoids request-id
    // collisions across concurrent clients and matches the serverless deploy.
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  app.get("/", (_req, res) => {
    res.type("text/plain").send(`${SERVER_NAME} is running. POST MCP requests to /mcp.`);
  });

  const port = parseInt(process.env.PORT || "3000", 10);
  app.listen(port, () => {
    console.error(`${SERVER_NAME} running on http://localhost:${port}/mcp`);
  });
}

const transport = process.env.TRANSPORT || "stdio";
if (transport === "http") {
  runHttp().catch((error) => {
    console.error("Server error:", error);
    process.exit(1);
  });
} else {
  runStdio().catch((error) => {
    console.error("Server error:", error);
    process.exit(1);
  });
}
