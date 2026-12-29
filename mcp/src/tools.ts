/**
 * 账户与期权开仓 / 平仓工具的处理逻辑（与 MCP 协议无关，便于单元测试）；被指派 / 行权 / 作废在 optionEvents.ts，股票工具在 stocks.ts，报价与未实现盈亏在 quotes.ts，周期盈亏在 periodPnl.ts，股息与利息在 cashIncome.ts。
 * 只把工具参数转成现有 REST 接口请求、把结果原样返回；不做业务计算或业务校验（FEAT-053 规则 1）。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient, BackendResult, QueryValue } from "./backend.js";

export type OptionType = "CALL" | "PUT";

export interface ListPositionsArgs {
  accountId: number;
  symbol?: string | undefined;
}

export interface RecordOpenArgs {
  accountId: number;
  symbol: string;
  expirationDate: string;
  strike: string;
  optionType: OptionType;
  action: "STO" | "BTO";
  contracts: number;
  netAmount: string;
  tradedAtLocal: string;
  multiplier?: number | undefined;
  note?: string | undefined;
  allowDuplicate?: boolean | undefined;
}

export interface RecordCloseArgs {
  accountId: number;
  symbol: string;
  expirationDate: string;
  strike: string;
  optionType: OptionType;
  action: "BTC" | "STC";
  contracts?: number | undefined;
  lotTradeIds?: number[] | undefined;
  netAmount: string;
  tradedAtLocal: string;
  note?: string | undefined;
  allowDuplicate?: boolean | undefined;
}

// ---------------------------------------------------------------- 结果构造

function jsonText(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function success(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: jsonText(data) }] };
}

export function failureText(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

export function unreachableMessage(baseUrl: string, timedOut: boolean): string {
  return timedOut
    ? `Option Manager 后端没有响应（${baseUrl} 超时），请确认后端正在运行（start.cmd）后重试`
    : `Option Manager 后端没有运行（${baseUrl} 连不上），请先运行 start.cmd`;
}

/** 非成功的后端结果 → 工具失败结果；后端的 HTTP 状态、code、message、details 原样带出（规则 4）。note 附加在 5xx 的 hint 和非 JSON 响应的说明之后 */
export function failureFromBackend(
  baseUrl: string,
  result: Exclude<BackendResult, { kind: "ok" }>,
  note?: string,
): CallToolResult {
  const suffix = note === undefined ? "" : `。${note}`;
  switch (result.kind) {
    case "unreachable":
      return failureText(unreachableMessage(baseUrl, result.timedOut));
    case "unexpected":
      return failureText(
        `后端返回了意外的响应（HTTP ${result.status}，不是 JSON${result.contentType ? `，Content-Type: ${result.contentType}` : ""}）。` +
          `请确认 ${baseUrl} 上运行的是 Option Manager 后端${suffix}`,
      );
    case "httpError": {
      const body = isRecord(result.body) ? result.body : { body: result.body };
      const payload: Record<string, unknown> = { httpStatus: result.status, ...body };
      if (result.status >= 500) payload["hint"] = `后端返回了意外的响应（HTTP ${result.status}），请查看后端日志${suffix}`;
      return { isError: true, content: [{ type: "text", text: jsonText(payload) }] };
    }
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------- list_accounts

export async function listAccounts(client: BackendClient): Promise<CallToolResult> {
  const result = await client.request({ method: "GET", path: "/api/accounts" });
  if (result.kind !== "ok") return failureFromBackend(client.baseUrl, result);
  if (!Array.isArray(result.data)) return unexpectedShape(client.baseUrl);
  const accounts = result.data.filter(isRecord).map((a) => ({ id: a["id"], name: a["name"] }));
  return success(accounts);
}

// ---------------------------------------------------------------- list_option_positions

const POSITION_FIELDS = [
  "symbol",
  "expirationDate",
  "strike",
  "optionType",
  "contractLabel",
  "multiplier",
  "direction",
  "contracts",
  "closeAction",
  "closable",
  "allowedCloseContracts",
  "openingNetTotal",
  "frozenCash",
  "dte",
  "expirationStatus",
  "daysPastExpiration",
  "remainingTradingDays",
  "expiresOnAdhocClosure",
  // FEAT-058：能否记录被指派 / 行权 / 作废，以及可记录的张数和日期
  "expiryPending",
  "expirable",
  "expiryContracts",
  "assignable",
  "assignChoices",
  "assignmentDateMax",
  "exercisable",
  "exerciseChoices",
  "exerciseDateMax",
  // FEAT-060 规则 7：每张平均开仓净额，以及拆股 / 合股调整后合约（FEAT-062）的交割属性与估值来源
  "averageNetPerContract",
  "adjusted",
  "adjustedContractId",
  "adjustmentLabel",
  "deliverableSymbol",
  "deliverableSharesPerContract",
  "deliverableCashPerContract",
  "deliverableCashPending",
  "splitRatioLabel",
  "splitEffectiveDate",
  "valuationSource",
  "valuationLabel",
] as const;

const LOT_FIELDS = [
  "tradeId",
  "action",
  "tradedAtLocal",
  "remainingContracts",
  "remainingNetAmount",
  "remainingFrozen",
  "closeDefault",
  "note",
  // FEAT-062：结转批次（action SPLIT_OPEN）的原开仓批次
  "carriedFrom",
] as const;

export function pick(source: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in source) out[field] = source[field];
  }
  return out;
}

export async function listOptionPositions(client: BackendClient, args: ListPositionsArgs): Promise<CallToolResult> {
  const result = await client.request({ method: "GET", path: "/api/option-positions", accountId: args.accountId });
  if (result.kind !== "ok") return failureFromBackend(client.baseUrl, result);
  if (!isRecord(result.data) || !Array.isArray(result.data["positions"])) return unexpectedShape(client.baseUrl);

  const wanted = args.symbol?.trim().toUpperCase();
  const positions = result.data["positions"]
    .filter(isRecord)
    // 调整后合约（如 ZEXA1）也按交割标的（ZEXA）匹配（FEAT-060，主会话确认 2026-12-08）
    .filter((p) => !wanted || [p["symbol"], p["deliverableSymbol"]].some((s) => typeof s === "string" && s.toUpperCase() === wanted))
    .map((p) => {
      const row = pick(p, POSITION_FIELDS);
      const lots = Array.isArray(p["lots"]) ? p["lots"].filter(isRecord).map((lot) => pick(lot, LOT_FIELDS)) : [];
      return { ...row, lots };
    });
  return success(positions);
}

export function unexpectedShape(baseUrl: string): CallToolResult {
  return failureText(`后端返回了意外的响应（结构不符合约定）。请确认 ${baseUrl} 上运行的是 Option Manager 后端`);
}

// ---------------------------------------------------------------- 防重复（Q289）

interface DuplicateQuery {
  accountId: number;
  symbol: string;
  expirationDate: string;
  strike: string;
  optionType: OptionType;
  action: string;
  contracts: number | undefined;
  netAmount: string;
  tradedAtLocal: string;
}

export const LOCAL_MINUTE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/;
const MAX_PAGES = 20;

/** 去掉正号、前导 0、小数末尾 0，便于比较 "120.3" 与 "120.30"；不是普通小数时返回 null（交给后端校验） */
export function canonicalDecimal(value: string): string | null {
  const m = /^\+?(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return null;
  const intPart = (m[1] ?? "").replace(/^0+(?=\d)/, "");
  const fracPart = (m[2] ?? "").replace(/0+$/, "");
  return fracPart === "" ? intPart : `${intPart}.${fracPart}`;
}

export type DuplicateCheck =
  | { kind: "none" }
  | { kind: "found"; trades: Record<string, unknown>[] }
  | { kind: "failed"; result: CallToolResult };

/** findInAllPages 的可选规则（资金流水查重用） */
interface PageRules {
  /** 有一行不符合就算响应结构不符合约定，检查没有完成 */
  isValid?: (item: Record<string, unknown>) => boolean;
  /** 读完这一页（至少一行）就可以停，不必翻完 */
  isLastPage?: (items: Record<string, unknown>[]) => boolean;
}

/**
 * 翻完列表接口的全部页（没有页数上限），收集符合 matches 的已有记录（股票、被指派 / 行权、拆股、股息 / 利息的查重）。
 * 查询被后端以 4xx 拒绝（参数本身不合法）时跳过检查，让写接口返回后端自己的错误；因其它原因没有完成时不写入。
 */
export async function findInAllPages(
  client: BackendClient,
  path: string,
  accountId: number,
  query: Record<string, QueryValue>,
  matches: (item: Record<string, unknown>) => boolean,
  { isValid, isLastPage }: PageRules = {},
): Promise<DuplicateCheck> {
  const found: Record<string, unknown>[] = [];
  for (let page = 1; ; page++) {
    const result = await client.request({ method: "GET", path, accountId, query: { ...query, page, size: 100 } });
    if (result.kind === "httpError" && result.status < 500) return { kind: "none" };
    if (result.kind !== "ok") return { kind: "failed", result: failureFromBackend(client.baseUrl, result) };
    if (!isRecord(result.data) || !Array.isArray(result.data["items"]) || typeof result.data["totalPages"] !== "number") {
      return { kind: "failed", result: unexpectedShape(client.baseUrl) };
    }
    const items = result.data["items"].filter(isRecord);
    if (isValid && !items.every(isValid)) return { kind: "failed", result: unexpectedShape(client.baseUrl) };
    found.push(...items.filter(matches));
    if (items.length === 0 || page >= result.data["totalPages"] || isLastPage?.(items)) break;
  }
  return found.length > 0 ? { kind: "found", trades: found } : { kind: "none" };
}

/**
 * 用交易列表接口查同账户、同合约、同方向、同张数、同净额、成交时间在同一分钟的已有记录。
 * 参数本身不合法（后端会拒绝）时跳过检查，让写接口返回后端自己的错误。
 */
async function findDuplicates(client: BackendClient, q: DuplicateQuery): Promise<DuplicateCheck> {
  const minute = LOCAL_MINUTE.exec(q.tradedAtLocal.trim());
  const net = canonicalDecimal(q.netAmount);
  if (!minute || net === null) return { kind: "none" };
  const date = minute[1] ?? "";
  const minuteKey = `${date}T${minute[2] ?? ""}`;

  const found: Record<string, unknown>[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await client.request({
      method: "GET",
      path: "/api/option-trades",
      accountId: q.accountId,
      query: {
        symbol: q.symbol,
        expirationDate: q.expirationDate,
        strike: q.strike,
        optionType: q.optionType,
        action: q.action,
        startDate: date,
        endDate: date,
        page,
        size: 100,
      },
    });
    if (result.kind === "unreachable") return { kind: "failed", result: failureFromBackend(client.baseUrl, result) };
    if (result.kind !== "ok" || !isRecord(result.data) || !Array.isArray(result.data["items"])) return { kind: "none" };

    for (const item of result.data["items"].filter(isRecord)) {
      const local = typeof item["tradedAtLocal"] === "string" ? item["tradedAtLocal"] : "";
      const itemNet = typeof item["netAmount"] === "string" ? canonicalDecimal(item["netAmount"]) : null;
      const sameContracts = q.contracts === undefined || item["contracts"] === q.contracts;
      if (local.startsWith(minuteKey) && itemNet === net && sameContracts && item["action"] === q.action) {
        found.push(item);
      }
    }
    const totalPages = typeof result.data["totalPages"] === "number" ? result.data["totalPages"] : 0;
    if (page >= totalPages) break;
  }
  return found.length > 0 ? { kind: "found", trades: found } : { kind: "none" };
}

function optionSummary(trade: Record<string, unknown>): string {
  return (
    `${String(trade["tradedAtLocal"] ?? "")} ${String(trade["action"] ?? "")} ${String(trade["contracts"] ?? "")} 张 ` +
    `${String(trade["contractLabel"] ?? "")}，净额 ${String(trade["netAmount"] ?? "")}`
  );
}

export function duplicateFailure(
  trades: Record<string, unknown>[],
  summarize: (trade: Record<string, unknown>) => string = optionSummary,
  /** 文案中的用词；拆股（FEAT-060）用"相同比例的拆股 / 合股记录"等。suffix 接在最后（FEAT-070） */
  wording: { what: string; idLabel: string; other: string; suffix?: string } = {
    what: "相同的记录",
    idLabel: "交易 id",
    other: "另一笔相同的交易",
  },
): CallToolResult {
  const ids = trades.map((t) => t["id"]);
  const summary = summarize(trades[0] ?? {});
  const payload = {
    code: "DUPLICATE_SUSPECTED",
    message:
      `疑似重复录入：本账户已有${wording.what}（${wording.idLabel} ${ids.join("、")}：${summary}），本次没有录入。` +
      `请先向用户确认；如果确实是${wording.other}，加参数 allowDuplicate: true 再调用。${wording.suffix ?? ""}`,
    existingTradeIds: ids,
    existingTrades: trades,
  };
  return { isError: true, content: [{ type: "text", text: jsonText(payload) }] };
}

// ---------------------------------------------------------------- record_option_open / record_option_close

export async function recordOptionOpen(client: BackendClient, args: RecordOpenArgs): Promise<CallToolResult> {
  if (!args.allowDuplicate) {
    const dup = await findDuplicates(client, { ...args, contracts: args.contracts });
    if (dup.kind === "failed") return dup.result;
    if (dup.kind === "found") return duplicateFailure(dup.trades);
  }
  const body: Record<string, unknown> = {
    symbol: args.symbol,
    expirationDate: args.expirationDate,
    strike: args.strike,
    optionType: args.optionType,
    action: args.action,
    contracts: args.contracts,
    netAmount: args.netAmount,
    tradedAtLocal: args.tradedAtLocal,
  };
  if (args.multiplier !== undefined) body["multiplier"] = args.multiplier;
  if (args.note !== undefined) body["note"] = args.note;
  const result = await client.request({ method: "POST", path: "/api/option-trades", accountId: args.accountId, body });
  return result.kind === "ok" ? success(result.data) : failureFromBackend(client.baseUrl, result);
}

export async function recordOptionClose(client: BackendClient, args: RecordCloseArgs): Promise<CallToolResult> {
  if (!args.allowDuplicate) {
    const dup = await findDuplicates(client, { ...args, contracts: args.contracts });
    if (dup.kind === "failed") return dup.result;
    if (dup.kind === "found") return duplicateFailure(dup.trades);
  }
  const body: Record<string, unknown> = {
    symbol: args.symbol,
    expirationDate: args.expirationDate,
    strike: args.strike,
    optionType: args.optionType,
    action: args.action,
    netAmount: args.netAmount,
    tradedAtLocal: args.tradedAtLocal,
  };
  if (args.contracts !== undefined) body["contracts"] = args.contracts;
  if (args.lotTradeIds !== undefined) body["lotTradeIds"] = args.lotTradeIds;
  if (args.note !== undefined) body["note"] = args.note;
  const result = await client.request({
    method: "POST",
    path: "/api/option-trades/closes",
    accountId: args.accountId,
    body,
  });
  return result.kind === "ok" ? success(result.data) : failureFromBackend(client.baseUrl, result);
}
