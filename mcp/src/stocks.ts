/**
 * 4 个股票工具的处理逻辑（FEAT-055）。同 tools.ts：只包装现有 REST 接口，不做业务计算或业务校验。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient } from "./backend.js";
import {
  duplicateFailure,
  failureFromBackend,
  isRecord,
  LOCAL_MINUTE,
  pick,
  success,
  unexpectedShape,
  type DuplicateCheck,
  type ListPositionsArgs,
} from "./tools.js";

type StockTradeType = "BUY" | "SELL" | "TRANSFER_IN";

interface StockWriteArgs {
  accountId: number;
  symbol: string;
  amount: string;
  note?: string | undefined;
  allowDuplicate?: boolean | undefined;
}

export interface RecordStockBuyArgs extends StockWriteArgs {
  shares: number;
  tradedAtLocal: string;
}

export interface RecordStockSellArgs extends StockWriteArgs {
  shares?: number | undefined;
  selectedLots?: { tradeId: number; shares: number }[] | undefined;
  tradedAtLocal: string;
}

export interface RecordStockTransferInArgs extends StockWriteArgs {
  shares: number;
  tradeDate: string;
}

// ---------------------------------------------------------------- list_stock_positions

const POSITION_FIELDS = ["symbol", "shares", "coveredShares", "availableShares", "totalCost", "averageCost"] as const;

const LOT_FIELDS = [
  "tradeId",
  "type",
  "tradedAtLocal",
  "tradeDate",
  "originalShares",
  "remainingShares",
  "originalCost",
  "remainingCost",
  "note",
] as const;

export async function listStockPositions(client: BackendClient, args: ListPositionsArgs): Promise<CallToolResult> {
  const result = await client.request({ method: "GET", path: "/api/stock-positions", accountId: args.accountId });
  if (result.kind !== "ok") return failureFromBackend(client.baseUrl, result);
  if (!isRecord(result.data) || !Array.isArray(result.data["positions"])) return unexpectedShape(client.baseUrl);

  const wanted = args.symbol?.trim().toUpperCase();
  const positions = result.data["positions"]
    .filter(isRecord)
    .filter((p) => !wanted || p["symbol"] === wanted)
    .map((p) => ({
      ...pick(p, POSITION_FIELDS),
      lots: Array.isArray(p["lots"]) ? p["lots"].filter(isRecord).map((lot) => pick(lot, LOT_FIELDS)) : [],
    }));
  return success(positions);
}

// ---------------------------------------------------------------- 防重复（Q304）

/**
 * 金额的数值键：有效数字 + 10 的幂，数值相等 ⇔ 键相等，不经过浮点数。
 * 接受后端 BigDecimal 能解析的非负写法（"1500.65"、"1500.650"、".65"、"1.50065E3"）；其它返回 null（交给后端校验）。
 */
export function decimalKey(value: string): string | null {
  const m = /^\+?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,6}))?$/.exec(value.trim());
  if (!m) return null;
  const fraction = m[2] ?? "";
  const digits = (m[1] ?? "") + fraction;
  if (digits === "") return null;
  const significant = digits.replace(/^0+/, "").replace(/0+$/, "");
  if (significant === "") return "0";
  const trailingZeros = digits.length - digits.replace(/0+$/, "").length;
  return `${significant}e${Number(m[3] ?? "0") - fraction.length + trailingZeros}`;
}

interface StockDuplicateQuery {
  accountId: number;
  type: StockTradeType;
  symbol: string;
  shares: number | undefined;
  amount: string;
  /** 买入 / 卖出：成交时间；转入不看日期，不传 */
  tradedAtLocal?: string;
}

/**
 * 用股票交易列表查同账户、同标的、同类型、同股数、同金额的已有记录；买入 / 卖出还要求成交时间在同一分钟，转入不看日期。
 * 参数本身不合法（后端会拒绝）时跳过检查，让写接口返回后端自己的错误；查询因其它原因没有完成时不写入。
 */
async function findStockDuplicates(client: BackendClient, q: StockDuplicateQuery): Promise<DuplicateCheck> {
  const symbol = q.symbol.trim().toUpperCase();
  const amount = decimalKey(q.amount);
  if (symbol === "" || amount === null || q.shares === undefined) return { kind: "none" };

  let minuteKey = "";
  let date: string | undefined;
  if (q.tradedAtLocal !== undefined) {
    const minute = LOCAL_MINUTE.exec(q.tradedAtLocal.trim());
    if (!minute) return { kind: "none" };
    minuteKey = minute[0];
    date = minute[1];
  }

  const found: Record<string, unknown>[] = [];
  // 没有页数上限：转入不按日期筛选，必须看完该标的的全部转入
  for (let page = 1; ; page++) {
    const result = await client.request({
      method: "GET",
      path: "/api/stock-trades",
      accountId: q.accountId,
      query: { symbol, type: q.type, startDate: date, endDate: date, page, size: 100 },
    });
    if (result.kind === "httpError" && result.status < 500) return { kind: "none" };
    if (result.kind !== "ok") return { kind: "failed", result: failureFromBackend(client.baseUrl, result) };
    if (!isRecord(result.data) || !Array.isArray(result.data["items"]) || typeof result.data["totalPages"] !== "number") {
      return { kind: "failed", result: unexpectedShape(client.baseUrl) };
    }

    const items = result.data["items"].filter(isRecord);
    for (const item of items) {
      if (
        item["type"] === q.type &&
        item["symbol"] === symbol &&
        item["shares"] === q.shares &&
        typeof item["amount"] === "string" &&
        decimalKey(item["amount"]) === amount &&
        // minuteKey 为空（转入）时恒成立
        String(item["tradedAtLocal"] ?? "").startsWith(minuteKey)
      ) {
        found.push(item);
      }
    }
    if (items.length === 0 || page >= result.data["totalPages"]) break;
  }
  return found.length > 0 ? { kind: "found", trades: found } : { kind: "none" };
}

const TYPE_LABELS: Record<StockTradeType, string> = { BUY: "买入", SELL: "卖出", TRANSFER_IN: "转入" };

// ---------------------------------------------------------------- record_stock_*

async function recordStock(
  client: BackendClient,
  type: StockTradeType,
  args: StockWriteArgs,
  /** 参与查重的股数（卖出没带 shares 时为各批之和） */
  compareShares: number | undefined,
  fields: { shares?: number | undefined; selectedLots?: unknown; tradedAtLocal?: string; tradeDate?: string },
): Promise<CallToolResult> {
  if (!args.allowDuplicate) {
    const dup = await findStockDuplicates(client, {
      accountId: args.accountId,
      type,
      symbol: args.symbol,
      shares: compareShares,
      amount: args.amount,
      tradedAtLocal: fields.tradedAtLocal,
    });
    if (dup.kind === "failed") return dup.result;
    if (dup.kind === "found") {
      return duplicateFailure(
        dup.trades,
        (t) =>
          `${String(t["tradeDate"] ?? t["tradedAtLocal"] ?? "")} ${TYPE_LABELS[type]} ${String(t["shares"])} 股 ` +
          `${String(t["symbol"])}，金额 ${String(t["amount"])}`,
      );
    }
  }
  // 值为 undefined 的字段不会出现在 JSON 里
  const body = { type, symbol: args.symbol, ...fields, amount: args.amount, note: args.note };
  const result = await client.request({ method: "POST", path: "/api/stock-trades", accountId: args.accountId, body });
  return result.kind === "ok" ? success(result.data) : failureFromBackend(client.baseUrl, result);
}

export function recordStockBuy(client: BackendClient, args: RecordStockBuyArgs): Promise<CallToolResult> {
  return recordStock(client, "BUY", args, args.shares, { shares: args.shares, tradedAtLocal: args.tradedAtLocal });
}

export function recordStockSell(client: BackendClient, args: RecordStockSellArgs): Promise<CallToolResult> {
  const compareShares = args.shares ?? args.selectedLots?.reduce((sum, lot) => sum + lot.shares, 0);
  return recordStock(client, "SELL", args, compareShares, {
    shares: args.shares,
    selectedLots: args.selectedLots,
    tradedAtLocal: args.tradedAtLocal,
  });
}

export function recordStockTransferIn(client: BackendClient, args: RecordStockTransferInArgs): Promise<CallToolResult> {
  return recordStock(client, "TRANSFER_IN", args, args.shares, { shares: args.shares, tradeDate: args.tradeDate });
}
