/**
 * 按账户查看当月 / 当前季度 / 今年的已实现盈亏和当前未实现盈亏快照（FEAT-057，与 MCP 协议无关，便于单元测试）。
 * 金额、笔数原样取自后端：不跨账户、不跨周期、不把期权与股票相加；这里只推出各周期的起点。
 * null 照旧保留，只有周期的股息、利息例外：后端没有时是 null，这里给 "0.00"（FEAT-070 规则 11）。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient, BackendRequest, BackendResult } from "./backend.js";
import { ShapeError, take, unrealizedTotals } from "./quotes.js";
import { failureFromBackend, isRecord, success, unexpectedShape } from "./tools.js";

const PERIODS = ["month", "quarter", "year"] as const;
type Period = (typeof PERIODS)[number];

/** 各周期的起点（含），只从后端给出的美东日期字符串推出，不经过 Date，所以与本机时钟和时区无关；格式不对为 null */
export function periodStarts(asOfDate: unknown): Record<Period, string> | null {
  const m = typeof asOfDate === "string" ? /^(\d{4})-(0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.exec(asOfDate) : null;
  const year = m?.[1];
  const month = m?.[2];
  if (year === undefined || month === undefined) return null;
  const quarterMonth = Math.floor((Number(month) - 1) / 3) * 3 + 1;
  return {
    month: `${year}-${month}-01`,
    quarter: `${year}-${String(quarterMonth).padStart(2, "0")}-01`,
    year: `${year}-01-01`,
  };
}

interface Account {
  id: number;
  name: string;
}

function accountOf(data: unknown): Account {
  if (!isRecord(data) || !Number.isSafeInteger(data["id"]) || typeof data["name"] !== "string") throw new ShapeError();
  return { id: data["id"] as number, name: data["name"] };
}

function periodOf(data: unknown, startDate: string, endDate: string): Record<string, unknown> {
  const summary = take(data, ["startDate", "endDate", "closedCount", "realizedPnlTotal", "option", "stock", "dividends", "interest"]);
  // 后端回显实际使用的范围；不是所请求的范围时，数字不属于这个周期
  if (summary["startDate"] !== startDate || summary["endDate"] !== endDate) throw new ShapeError();
  return {
    ...summary,
    option: take(summary["option"], ["closedCount", "realizedPnl"]),
    stock: take(summary["stock"], ["closedCount", "realizedPnl"]),
    dividends: summary["dividends"] ?? "0.00",
    interest: summary["interest"] ?? "0.00",
  };
}

/** 后端请求没有成功；由 getPeriodPnl 统一转成失败结果 */
class BackendFailure extends Error {
  constructor(readonly result: Exclude<BackendResult, { kind: "ok" }>) {
    super("backend request failed");
  }
}

async function read(client: BackendClient, request: BackendRequest): Promise<unknown> {
  const result = await client.request(request);
  if (result.kind !== "ok") throw new BackendFailure(result);
  return result.data;
}

async function accountsFor(client: BackendClient, accountId: number | undefined): Promise<Account[]> {
  if (accountId !== undefined) {
    return [accountOf(await read(client, { method: "GET", path: `/api/accounts/${accountId}` }))];
  }
  const data = await read(client, { method: "GET", path: "/api/accounts" });
  if (!Array.isArray(data)) throw new ShapeError();
  return data.map(accountOf);
}

async function accountPnl(
  client: BackendClient,
  account: Account,
  starts: Record<Period, string>,
  endDate: string,
): Promise<Record<string, unknown>> {
  const period = async (name: Period) =>
    periodOf(
      await read(client, {
        method: "GET",
        path: "/api/pnl-summary",
        accountId: account.id,
        query: { startDate: starts[name], endDate },
      }),
      starts[name],
      endDate,
    );
  const [month, quarter, year, unrealized] = await Promise.all([
    period("month"),
    period("quarter"),
    period("year"),
    read(client, { method: "GET", path: "/api/positions/unrealized-summary", accountId: account.id }).then(
      unrealizedTotals,
    ),
  ]);
  return { accountId: account.id, accountName: account.name, month, quarter, year, unrealized };
}

/** 任一请求失败 → 整个失败，不返回一部分账户或周期；不重试 */
export async function getPeriodPnl(
  client: BackendClient,
  args: { accountId?: number | undefined },
): Promise<CallToolResult> {
  try {
    const accounts = await accountsFor(client, args.accountId);
    const first = accounts[0];
    // 系统里至少有默认账户，且账户不能删除
    if (first === undefined) throw new ShapeError();

    // 美东今天只取一次，所有账户、所有周期共用；它不分账户，但首页接口要求指定一个
    const dashboard = await read(client, { method: "GET", path: "/api/dashboard", accountId: first.id });
    const asOfDate = isRecord(dashboard) ? dashboard["asOfDate"] : undefined;
    const starts = periodStarts(asOfDate);
    if (typeof asOfDate !== "string" || starts === null) throw new ShapeError();

    return success({
      asOfDate,
      accounts: await Promise.all(accounts.map((account) => accountPnl(client, account, starts, asOfDate))),
    });
  } catch (error) {
    if (error instanceof BackendFailure) return failureFromBackend(client.baseUrl, error.result);
    if (error instanceof ShapeError) return unexpectedShape(client.baseUrl);
    throw error;
  }
}
