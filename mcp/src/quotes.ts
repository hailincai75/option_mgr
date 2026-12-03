/**
 * 刷新报价与查看未实现盈亏（FEAT-056，与 MCP 协议无关，便于单元测试）。
 * 价格、市值、盈亏、合计都原样取自后端：不计算、不重新合计、不把 null 换成 0；只拼刷新结果的说明文字。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient, BackendRequest } from "./backend.js";
import { failureFromBackend, failureText, isRecord, success, unexpectedShape } from "./tools.js";

/** 刷新是同步的（标的逐个拉取，还可能先等定时拉取），所以单独放宽到 120 秒；其它请求用默认的 15 秒 */
export const REFRESH_TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------- refresh_quotes

export function refreshTimeoutMessage(baseUrl: string): string {
  return (
    `刷新超过 120 秒还没有完成（${baseUrl}）。后端可能仍在刷新，请不要马上再次刷新；` +
    "等 1–2 分钟后用 get_unrealized_pnl 查看报价时间"
  );
}

const EASTERN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** UTC 时间 → 美东 "YYYY-MM-DD HH:mm:ss"；不足一秒向上取整，保证到了所写的时间一定可以刷新 */
export function easternSeconds(instant: unknown): string | null {
  if (typeof instant !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(instant)) return null;
  const millis = Date.parse(instant);
  if (Number.isNaN(millis)) return null;
  const parts = Object.fromEntries(
    EASTERN.formatToParts(new Date(Math.ceil(millis / 1000) * 1000)).map((p) => [p.type, p.value]),
  );
  return `${parts["year"]}-${parts["month"]}-${parts["day"]} ${parts["hour"]}:${parts["minute"]}:${parts["second"]}`;
}

/** 一个标的没有完全更新的原因；完全更新为 null；不认识的结果为 undefined */
function incompleteReason(row: Record<string, unknown>): string | null | undefined {
  switch (row["result"]) {
    case "FALLBACK":
      return "期权报价没有更新，仍是上次的值；标的价已更新";
    case "FAILED":
      return "期权报价和标的价都没有更新，仍是上次的值";
    case "SUCCESS": {
      // underlyingPriceSource 为 null = 期权数据源和 Finnhub 都没有给出标的价
      const source = row["underlyingPriceSource"];
      if (source === null) return "标的价没有更新，仍是上次的值";
      return typeof source === "string" ? null : undefined;
    }
    default:
      return undefined;
  }
}

/** 规则 4 的说明文字；后端响应不符合约定时为 null。是否失败只看每个标的的结果，不看 status.warning */
export function refreshMessage(data: unknown): string | null {
  if (!isRecord(data) || !Array.isArray(data["results"]) || !isRecord(data["status"])) return null;

  if (data["performed"] === false) {
    const last = data["status"]["lastRefreshAtLocal"];
    const available = easternSeconds(data["status"]["refreshAvailableAt"]);
    if (data["reason"] !== "COOLDOWN" || typeof last !== "string" || available === null) return null;
    return `1 分钟内已刷新过（上次 ${last.replace("T", " ")} 美东），这次没有重新拉取；${available} 美东后可再刷新`;
  }
  if (data["performed"] !== true) return null;

  const results: unknown[] = data["results"];
  if (results.length === 0) return "没有需要刷新的标的";
  const incomplete: string[] = [];
  for (const row of results) {
    if (!isRecord(row) || typeof row["symbol"] !== "string") return null;
    const reason = incompleteReason(row);
    if (reason === undefined) return null;
    if (reason !== null) incomplete.push(`${row["symbol"]}（${reason}）`);
  }
  return incomplete.length === 0
    ? `已刷新 ${results.length} 个标的的报价`
    : `已刷新，但 ${incomplete.length} 个标的没有完全更新：${incomplete.join("；")}`;
}

/** 等同网页的"立即刷新"。只发一次请求：不重试、不等冷却结束 */
export async function refreshQuotes(client: BackendClient): Promise<CallToolResult> {
  const result = await client.request({
    method: "POST",
    path: "/api/market-data/refresh",
    timeoutMs: REFRESH_TIMEOUT_MS,
  });
  if (result.kind === "unreachable" && result.timedOut) return failureText(refreshTimeoutMessage(client.baseUrl));
  if (result.kind !== "ok") return failureFromBackend(client.baseUrl, result);
  const message = refreshMessage(result.data);
  if (message === null || !isRecord(result.data)) return unexpectedShape(client.baseUrl);
  const { performed, reason, results, status } = result.data;
  return success({ message, performed, reason, results, status });
}

// ---------------------------------------------------------------- get_unrealized_pnl

const GROUP_FIELDS = ["marketValue", "unrealizedPnl", "includedCount", "noQuoteCount", "expiredPendingCount"] as const;

const PNL_FIELDS = [
  "marketValue",
  "unrealizedPnl",
  "unrealizedPnlPercent",
  "unrealizedStatus",
  "unrealizedLabel",
] as const;

const OPTION_FIELDS = [
  "contractLabel",
  "symbol",
  "expirationDate",
  "strike",
  "optionType",
  "direction",
  "contracts",
  "multiplier",
  "openingNetTotal",
  "expirationStatus",
  ...PNL_FIELDS,
] as const;

const STOCK_FIELDS = ["symbol", "shares", "totalCost", "averageCost", ...PNL_FIELDS] as const;

const OPTION_QUOTE_FIELDS = [
  "bid",
  "ask",
  "mark",
  "markBasis",
  "source",
  "quoteTimeLocal",
  "manual",
  "manualEnteredAtLocal",
  "contractStatusLabel",
  "fetchFailed",
  "staleLabel",
] as const;

const UNDERLYING_QUOTE_FIELDS = [
  "price",
  "source",
  "quoteTimeLocal",
  "manual",
  "manualEnteredAtLocal",
  "fetchFailed",
  "staleLabel",
] as const;

const MARKET_DATA_FIELDS = [
  "stale",
  "warning",
  "lastSuccessAtLocal",
  "lastAttemptAtLocal",
  "lastRefreshAtLocal",
  "refreshAvailableAt",
  "refreshAllowed",
] as const;

/** 后端响应不符合约定（缺字段或类型不对） */
export class ShapeError extends Error {}

/** 原样取出约定的字段；后端对没有值的字段返回 null，所以缺字段 = 响应异常，不能当作"无报价" */
export function take(source: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!isRecord(source)) throw new ShapeError();
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (!(field in source)) throw new ShapeError();
    out[field] = source[field];
  }
  return out;
}

/** GET /api/positions/unrealized-summary 的合计，原样取出 */
export function unrealizedTotals(summary: unknown): Record<string, unknown> {
  const totals = take(summary, ["asOfDate", "option", "stock", "total", "excludedLabel"]);
  return {
    asOfDate: totals["asOfDate"],
    option: take(totals["option"], GROUP_FIELDS),
    stock: take(totals["stock"], GROUP_FIELDS),
    total: take(totals["total"], GROUP_FIELDS),
    excludedLabel: totals["excludedLabel"],
  };
}

function positionsOf(data: unknown): Record<string, unknown>[] {
  if (!isRecord(data) || !Array.isArray(data["positions"])) throw new ShapeError();
  return data["positions"].map((row: unknown) => {
    if (!isRecord(row)) throw new ShapeError();
    return row;
  });
}

export async function getUnrealizedPnl(client: BackendClient, args: { accountId: number }): Promise<CallToolResult> {
  const { accountId } = args;
  const requests: BackendRequest[] = [
    { method: "GET", path: "/api/positions/unrealized-summary", accountId },
    { method: "GET", path: "/api/option-positions", accountId },
    { method: "GET", path: "/api/stock-positions", accountId },
    { method: "GET", path: "/api/market-data/status" },
  ];
  // 同时发出，尽量取自同一时刻；任一失败 → 整个失败，不返回一部分数据
  const data: unknown[] = [];
  for (const result of await Promise.all(requests.map((r) => client.request(r)))) {
    if (result.kind !== "ok") return failureFromBackend(client.baseUrl, result);
    data.push(result.data);
  }
  const [summary, options, stocks, status] = data;

  try {
    const { asOfDate, ...totals } = unrealizedTotals(summary);
    return success({
      accountId,
      asOfDate,
      summary: totals,
      options: positionsOf(options).map((p) => ({
        ...take(p, OPTION_FIELDS),
        optionQuote: take(p["optionQuote"], OPTION_QUOTE_FIELDS),
        underlyingQuote: take(p["underlyingQuote"], UNDERLYING_QUOTE_FIELDS),
      })),
      stocks: positionsOf(stocks).map((p) => ({
        ...take(p, STOCK_FIELDS),
        quote: take(p["quote"], UNDERLYING_QUOTE_FIELDS),
      })),
      marketData: take(status, MARKET_DATA_FIELDS),
    });
  } catch (error) {
    if (error instanceof ShapeError) return unexpectedShape(client.baseUrl);
    throw error;
  }
}
