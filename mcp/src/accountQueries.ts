/**
 * 按账户逐个查询的只读工具共用的部分（docs/api/FEAT-071.md "共同规则"）：取账户、读后端、失败转换、分页。
 * 任一请求失败 → 整个工具失败，不返回一部分账户；不重试。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient, BackendRequest, BackendResult } from "./backend.js";
import { ShapeError, take as takePresent } from "./quotes.js";
import { failureFromBackend, failureText, isRecord, success, unexpectedShape } from "./tools.js";

export interface Account {
  id: number;
  name: string;
}

function accountOf(data: unknown): Account {
  if (!isRecord(data) || !Number.isSafeInteger(data["id"]) || typeof data["name"] !== "string") throw new ShapeError();
  return { id: data["id"] as number, name: data["name"] };
}

/** 后端请求没有成功；由 answer 统一转成失败结果 */
class BackendFailure extends Error {
  constructor(readonly result: Exclude<BackendResult, { kind: "ok" }>) {
    super("backend request failed");
  }
}

/** 查询不能给出可靠的结果；message 原样作为失败说明 */
export class QueryFailure extends Error {}

export async function read(client: BackendClient, request: BackendRequest): Promise<unknown> {
  const result = await client.request(request);
  if (result.kind !== "ok") throw new BackendFailure(result);
  return result.data;
}

/** 指定的账户，或全部账户（顺序同后端） */
export async function accountsFor(client: BackendClient, accountId: number | undefined): Promise<Account[]> {
  if (accountId !== undefined) {
    return [accountOf(await read(client, { method: "GET", path: `/api/accounts/${accountId}` }))];
  }
  const data = await read(client, { method: "GET", path: "/api/accounts" });
  if (!Array.isArray(data)) throw new ShapeError();
  return data.map(accountOf);
}

/** 运行查询；后端失败或响应结构不符合约定时返回失败结果 */
export async function answer(client: BackendClient, query: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return success(await query());
  } catch (error) {
    if (error instanceof BackendFailure) return failureFromBackend(client.baseUrl, error.result);
    if (error instanceof QueryFailure) return failureText(error.message);
    if (error instanceof ShapeError) return unexpectedShape(client.baseUrl);
    throw error;
  }
}

/** 每个账户各查一次（并发），结果以 accountId、accountName 开头，顺序同 list_accounts */
export async function perAccount(
  client: BackendClient,
  accountId: number | undefined,
  query: (account: Account) => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>[]> {
  const accounts = await accountsFor(client, accountId);
  return Promise.all(
    accounts.map(async (a) => ({ accountId: a.id, accountName: a.name, ...(await query(a)) })),
  );
}

// ---------------------------------------------------------------- 响应结构

const NUMBERS = new Set([
  "attentionCount", "upcomingCount", "contracts", "dte", "remainingTradingDays", "shares", "coveredShares",
  "uncoveredContracts", "uncoveredShares", "uncoveredShortfallHeldShares", "rollCount", "rollNumber", "tradeId",
  "valuedCount", "estimatedCount", "gapCount", "id", "sourceId", "multiplier", "closedCount", "sharesBefore",
  "sharesAfter", "assignmentTradeId", "exerciseTradeId", "splitTradeId",
]);
const BOOLEANS = new Set(["stale", "adjusted", "hasAuditLog"]);

/** 取出约定的值字段并检查类型：上面列出的是数字 / 布尔，其余（含金额）是字符串；null 都接受，原样保留 */
export function takeValues(source: unknown, fields: readonly string[]): Record<string, unknown> {
  const out = takePresent(source, fields);
  for (const [field, value] of Object.entries(out)) {
    const type = NUMBERS.has(field) ? "number" : BOOLEANS.has(field) ? "boolean" : "string";
    if (value !== null && typeof value !== type) throw new ShapeError();
  }
  return out;
}

/** 一定有值的条数 */
export function countOf(source: unknown, field: string): number {
  const value = takePresent(source, [field])[field];
  if (!Number.isSafeInteger(value)) throw new ShapeError();
  return value as number;
}

/** 约定为数组的字段；不是数组 = 响应异常，不当成空 */
export function listOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ShapeError();
  return value;
}

/** 可为 null 的对象：null 原样保留，否则取约定的字段 */
export function takeOrNull(value: unknown, fields: readonly string[]): Record<string, unknown> | null {
  return value === null ? null : takeValues(value, fields);
}

/** [{ label, … }] → [label, …] */
export function textsOf(value: unknown, field: string): unknown[] {
  return listOf(value).map((item) => takeValues(item, [field])[field]);
}

// ---------------------------------------------------------------- 分页

export interface PageArgs {
  page?: number | undefined;
  size?: number | undefined;
}

export interface Page {
  page: number;
  size: number;
}

export function pageOf(args: PageArgs): Page {
  return { page: args.page ?? 1, size: args.size ?? 20 };
}

/** 一个账户的分页说明；后面没有更多时没有 message 这个键 */
export function pageInfo(totalItems: number, { page, size }: Page): Record<string, unknown> {
  const remaining = Math.max(0, totalItems - page * size);
  return {
    totalItems,
    remaining,
    ...(remaining > 0 ? { message: `还有 ${remaining} 条没有列出，用 page: ${page + 1} 继续查看` } : {}),
  };
}

export function pageSlice<T>(items: readonly T[], { page, size }: Page): T[] {
  return items.slice((page - 1) * size, page * size);
}
