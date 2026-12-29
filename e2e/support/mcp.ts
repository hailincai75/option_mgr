import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { BACKEND_URL } from './backend'
import { expect } from './fixtures'

/**
 * The real MCP server (mcp/dist, or E2E_MCP_ENTRY) as a child process with the official SDK client, and a local proxy that
 * records its requests and can break some of them. Used by FEAT-071 and FEAT-072 (tools that only read).
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

export type Json = Record<string, unknown>

// ------------------------------------------------------------------------------------------------ MCP client

export interface McpHandle {
  client: Client
  close: () => Promise<void>
}

export async function startMcp(apiUrl = BACKEND_URL): Promise<McpHandle> {
  if (!existsSync(MCP_ENTRY)) throw new Error(`MCP server not built: ${MCP_ENTRY} (run "cd mcp && npm run build")`)
  const transport = new StdioClientTransport({
    command: process.execPath, args: [MCP_ENTRY], env: { ...getDefaultEnvironment(), OPTIONMGR_API_URL: apiUrl }, stderr: 'pipe',
  })
  const client = new Client({ name: 'option-mgr-e2e', version: '0.0.1' })
  await client.connect(transport)
  return { client, close: () => client.close().catch(() => undefined) }
}

/** A call rejected by the protocol counts as failed too. */
export async function call(client: Client, name: string, args: Json): Promise<{ failed: boolean; text: string; data: unknown }> {
  try {
    const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 })) as {
      content?: { type: string; text?: string }[]
      isError?: boolean
    }
    const text = (r.content ?? []).map((c) => c.text ?? '').join('\n')
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
    return { failed: r.isError === true, text, data }
  } catch (e) {
    return { failed: true, text: e instanceof Error ? e.message : String(e), data: undefined }
  }
}

export interface Answer extends Json {
  accounts: Json[]
}

export async function ok(client: Client, name: string, args: Json = {}): Promise<Answer> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} ${JSON.stringify(args)} should succeed, got: ${r.text}`).toBe(false)
  return r.data as Answer
}

/** The only entry of a call with an accountId. */
export async function one(client: Client, name: string, args: Json): Promise<Json> {
  const { accounts } = await ok(client, name, args)
  expect(accounts).toHaveLength(1)
  return accounts[0]!
}

/** A failed call never carries data of an account. */
export async function fails(client: Client, name: string, args: Json = {}): Promise<{ text: string; data: Json }> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} ${JSON.stringify(args)} should fail, got: ${r.text}`).toBe(true)
  expect(r.text).not.toMatch(/accountName|"accounts"/)
  return { text: r.text, data: (r.data ?? {}) as Json }
}

// ------------------------------------------------------------------------------------------------ REST

export async function rest(url: string, account = 1): Promise<Json> {
  const r = await fetch(`${BACKEND_URL}${url}`, { headers: { 'X-Account-Id': String(account) } })
  expect(r.status, url).toBe(200)
  return (await r.json()) as Json
}

export const pick = (o: Json, keys: string[]): Json =>
  Object.fromEntries(keys.map((k) => {
    expect(o, `the backend returns ${k}`).toHaveProperty(k)
    return [k, o[k]]
  }))
export const pickOrNull = (o: unknown, keys: string[]): Json | null => (o === null ? null : pick(o as Json, keys))
export const rows = (v: unknown): Json[] => v as Json[]
export const col = (v: unknown, key: string): unknown[] => rows(v).map((r) => r[key])

// ------------------------------------------------------------------------------------------------ proxy

export interface Request {
  method: string
  path: string
  query: URLSearchParams
  account: string | undefined
}

export async function closeServer(s: http.Server): Promise<void> {
  const closed = new Promise<void>((r) => s.close(() => r()))
  s.closeAllConnections()
  await closed
}

export async function listen(s: http.Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, () => r()))
  return `http://localhost:${(s.address() as AddressInfo).port}`
}

/** Forwards to the backend and records; requests for which `broken` is true are answered with a 500. */
export async function startProxy(requests: Request[], broken: (r: Request) => boolean = () => false): Promise<{ url: string; server: http.Server }> {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'
    const header = req.headers['x-account-id']
    const account = typeof header === 'string' ? header : undefined
    const request = { method: req.method ?? '', path: url.split('?')[0]!, query: new URLSearchParams(url.split('?')[1] ?? ''), account }
    requests.push(request)
    const send = (status: number, body: string): void => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(body)
    }
    if (broken(request)) {
      send(500, JSON.stringify({
        code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: request.path, timestamp: '2026-12-28T15:00:00Z', details: [],
      }))
      return
    }
    // the tools under test only read; anything else is recorded and refused
    if (request.method !== 'GET') return send(405, '{}')
    fetch(`${BACKEND_URL}${url}`, { headers: account === undefined ? {} : { 'X-Account-Id': account } })
      .then(async (r) => send(r.status, await r.text()))
      .catch(() => send(599, '{}'))
  })
  return { url: await listen(server), server }
}

/** Starts proxy and MCP server for `body`, and stops both. */
export async function withProxy(
  body: (client: Client, requests: Request[]) => Promise<void>, broken?: (r: Request) => boolean,
): Promise<void> {
  const requests: Request[] = []
  const { url, server } = await startProxy(requests, broken)
  try {
    const mcp = await startMcp(url)
    try {
      await body(mcp.client, requests)
    } finally {
      await mcp.close()
    }
  } finally {
    await closeServer(server)
  }
}
