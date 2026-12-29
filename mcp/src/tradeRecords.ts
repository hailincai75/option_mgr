/** 交易记录和平仓记录（FEAT-072，docs/api/FEAT-072.md）：筛选、次序、分页、合计都由后端做，这里只挑选字段。 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  answer,
  countOf,
  listOf,
  pageInfo,
  pageOf,
  perAccount,
  read,
  takeOrNull,
  takeValues,
  type PageArgs,
} from "./accountQueries.js";
import type { BackendClient } from "./backend.js";
import { take } from "./quotes.js";
import { failureText } from "./tools.js";

export interface ListTradesArgs extends PageArgs {
  kind: "OPTION" | "STOCK";
  accountId?: number | undefined;
  symbol?: string | undefined;
  actions?: string[] | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  expirationDate?: string | undefined;
  strike?: string | undefined;
  optionType?: "CALL" | "PUT" | undefined;
}

export interface ListClosedTradesArgs extends PageArgs {
  accountId?: number | undefined;
  type?: "OPTION" | "STOCK" | undefined;
  symbol?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}

const OPTION_FIELDS = [
  "id",
  "tradedAtLocal",
  "action",
  "contractLabel",
  "symbol",
  "expirationDate",
  "strike",
  "optionType",
  "multiplier",
  "contracts",
  "deliverableSymbol",
  "netAmount",
  "cashChange",
  "realizedPnl",
] as const;
const COVERED_LOT_FIELDS = ["tradeId", "action", "tradedAtLocal", "contracts", "netAmount"] as const;
const STOCK_FIELDS = [
  "tradeDate",
  "symbol",
  "shares",
  "fractionalShares",
  "amount",
  "pricePerShare",
  "cashChange",
  "realizedPnl",
  "soldCost",
  "lotMode",
] as const;
const SOLD_LOT_FIELDS = ["tradeId", "type", "tradedAtLocal", "shares", "cost"] as const;
const CLOSED_FIELDS = [
  "type",
  "id",
  "tradedAtLocal",
  "action",
  "symbol",
  "contractLabel",
  "deliverableSymbol",
  "closedDirection",
  "contracts",
  "shares",
  "fractionalShares",
  "openingNetTotal",
  "closeNetAmount",
  "realizedPnl",
  "note",
] as const;

function lotsOrNull(value: unknown, fields: readonly string[]): Record<string, unknown>[] | null {
  return value === null ? null : listOf(value).map((lot) => takeValues(lot, fields));
}

function optionTrade(data: unknown): Record<string, unknown> {
  const { coveredLots, carriedFrom } = take(data, ["coveredLots", "carriedFrom"]);
  return {
    ...takeValues(data, OPTION_FIELDS),
    coveredLots: lotsOrNull(coveredLots, COVERED_LOT_FIELDS),
    carriedFrom: takeOrNull(carriedFrom, ["tradeId", "action", "tradedAtLocal"]),
    ...takeValues(data, ["note", "hasAuditLog"]),
  };
}

function stockTrade(data: unknown): Record<string, unknown> {
  const { soldLots, split } = take(data, ["soldLots", "split"]);
  return {
    ...takeValues(data, ["id", "tradedAtLocal"]),
    // 与参数 actions 和期权行用同一个名称
    action: takeValues(data, ["type"])["type"],
    ...takeValues(data, STOCK_FIELDS),
    soldLots: lotsOrNull(soldLots, SOLD_LOT_FIELDS),
    ...takeValues(data, ["assignmentTradeId", "exerciseTradeId", "splitTradeId"]),
    split: takeOrNull(split, ["ratioLabel", "effectiveDate", "sharesBefore", "sharesAfter"]),
    ...takeValues(data, ["note", "hasAuditLog"]),
  };
}

export async function listTrades(client: BackendClient, args: ListTradesArgs): Promise<CallToolResult> {
  const { kind, symbol, startDate, endDate, expirationDate, strike, optionType } = args;
  const isOption = kind === "OPTION";
  if (!isOption && [expirationDate, strike, optionType].some((v) => v !== undefined)) {
    return failureText("expirationDate、strike、optionType 只用于 kind: OPTION");
  }
  const page = pageOf(args);
  const actions = args.actions?.join(",");
  const query = isOption
    ? { symbol, action: actions, startDate, endDate, expirationDate, strike, optionType, ...page }
    : { symbol, type: actions, startDate, endDate, ...page };
  return answer(client, async () => ({
    kind,
    ...page,
    accounts: await perAccount(client, args.accountId, async (account) => {
      const data = await read(client, {
        method: "GET",
        path: isOption ? "/api/option-trades" : "/api/stock-trades",
        accountId: account.id,
        query,
      });
      return {
        ...pageInfo(countOf(data, "totalItems"), page),
        trades: listOf(take(data, ["items"])["items"]).map(isOption ? optionTrade : stockTrade),
      };
    }),
  }));
}

export async function listClosedTrades(client: BackendClient, args: ListClosedTradesArgs): Promise<CallToolResult> {
  const { type, symbol, startDate, endDate } = args;
  const page = pageOf(args);
  return answer(client, async () => ({
    ...page,
    accounts: await perAccount(client, args.accountId, async (account) => {
      const data = await read(client, {
        method: "GET",
        path: "/api/closed-trades",
        accountId: account.id,
        query: { type, symbol, startDate, endDate, ...page },
      });
      return {
        // 全部符合条件的，不只是这一页
        closedCount: countOf(data, "filteredCount"),
        realizedPnlTotal: takeValues(data, ["filteredRealizedPnlTotal"])["filteredRealizedPnlTotal"],
        ...pageInfo(countOf(data, "totalItems"), page),
        trades: listOf(take(data, ["items"])["items"]).map((row) => takeValues(row, CLOSED_FIELDS)),
      };
    }),
  }));
}
