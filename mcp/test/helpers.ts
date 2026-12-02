import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { FetchLike } from "../src/backend.js";
import { createServer, type CreateServerOptions } from "../src/server.js";

export interface RecordedRequest {
  method: string;
  url: URL;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export type Handler = (req: RecordedRequest) => Response | Promise<Response>;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export function backendError(status: number, code: string, message: string, path: string, details: unknown[] = []) {
  return json(status, { code, message, status, path, timestamp: "2026-11-27T15:00:00Z", details });
}

export function emptyTradePage(): Response {
  return json(200, { items: [], page: 1, size: 100, totalItems: 0, totalPages: 0 });
}

/** 模拟 HTTP：记录每个请求并交给 handler */
export function fakeFetch(handler: Handler): { fetch: FetchLike; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = new URL(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const req: RecordedRequest = { method: init?.method ?? "GET", url, path: url.pathname, headers, body };
    requests.push(req);
    return handler(req);
  };
  return { fetch: fetchImpl, requests };
}

export async function connect(options: CreateServerOptions): Promise<Client> {
  const server = createServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

export function text(result: CallToolResult): string {
  const first = result.content[0];
  if (!first || first.type !== "text") throw new Error("expected text content");
  return first.text;
}

export function parsed(result: CallToolResult): unknown {
  return JSON.parse(text(result));
}
