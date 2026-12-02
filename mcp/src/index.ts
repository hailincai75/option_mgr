#!/usr/bin/env node
/**
 * 入口：stdio 传输，不监听任何网络端口（Q292）。
 * 注意：stdout 是 MCP 协议通道，日志只能写 stderr。
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveApiUrl } from "./config.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const apiUrl = process.env["OPTIONMGR_API_URL"];
  const config = resolveApiUrl(apiUrl);
  if (config.ok) {
    console.error(`[option-manager-mcp] backend: ${config.baseUrl}`);
  } else {
    console.error(`[option-manager-mcp] ${config.message}`);
  }
  const server = createServer({ apiUrl });
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  console.error(`[option-manager-mcp] 启动失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
