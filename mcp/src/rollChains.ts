/** 展期链和可能的展期（FEAT-071，docs/api/FEAT-071.md）：后端一次给出全部链，这里只过滤、计数、截取一页，次序不变。 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { answer, listOf, pageInfo, pageOf, pageSlice, perAccount, read, takeValues, type PageArgs } from "./accountQueries.js";
import type { BackendClient } from "./backend.js";
import { ShapeError, take } from "./quotes.js";

export const ROLL_STATUSES = ["IN_PROGRESS", "ENDED", "ALL"] as const;
export type RollStatus = (typeof ROLL_STATUSES)[number];

export interface ListRollChainsArgs extends PageArgs {
  accountId?: number | undefined;
  status?: RollStatus | undefined;
  symbol?: string | undefined;
  includeRows?: boolean | undefined;
}

const CHAIN_FIELDS = [
  "chainId",
  "symbol",
  "optionType",
  "direction",
  "status",
  "statusLabel",
  "rollCount",
  "cumulativeNet",
  "realizedPnl",
  "currentPnl",
  "currentPnlLabel",
  "finalPnl",
] as const;
const OPEN_CONTRACT_FIELDS = [
  "contractLabel",
  "contracts",
  "direction",
  "adjustmentLabel",
  "unrealizedPnl",
  "unrealizedLabel",
] as const;
const ROW_FIELDS = [
  "tradeId",
  "tradedAtLocal",
  "typeLabel",
  "action",
  "contractLabel",
  "adjustedContractLabel",
  "splitRatio",
  "contracts",
  "cashChange",
  "realizedPnl",
  "rollNumber",
  "rollNetAmount",
] as const;
const TRADE_FIELDS = ["tradeId", "action", "tradedAtLocal", "contractLabel", "contracts", "cashChange"] as const;

function chainOf(data: unknown, includeRows: boolean): Record<string, unknown> {
  return {
    ...takeValues(data, CHAIN_FIELDS),
    openContracts: listOf(take(data, ["openContracts"])["openContracts"]).map((c) => takeValues(c, OPEN_CONTRACT_FIELDS)),
    ...takeValues(data, ["startDate", "endDate"]),
    ...(includeRows ? { rows: listOf(take(data, ["rows"])["rows"]).map((r) => takeValues(r, ROW_FIELDS)) } : {}),
  };
}

function suggestionOf(data: unknown): Record<string, unknown> {
  const { close, candidates } = take(data, ["close", "candidates"]);
  return { close: takeValues(close, TRADE_FIELDS), candidates: listOf(candidates).map((t) => takeValues(t, TRADE_FIELDS)) };
}

export async function listRollChains(client: BackendClient, args: ListRollChainsArgs): Promise<CallToolResult> {
  const page = pageOf(args);
  const status = args.status ?? "IN_PROGRESS";
  const symbol = (args.symbol ?? "").trim().toUpperCase();
  return answer(client, async () => ({
    ...page,
    accounts: await perAccount(client, args.accountId, async (account) => {
      const [chainData, suggestionData] = await Promise.all([
        read(client, { method: "GET", path: "/api/option-rolls/chains", accountId: account.id }),
        read(client, { method: "GET", path: "/api/option-rolls/suggestions", accountId: account.id }),
      ]);
      const ofSymbol = listOf(take(chainData, ["chains"])["chains"])
        .map((chain) => {
          const key = take(chain, ["symbol", "status"]);
          if (key["status"] !== "IN_PROGRESS" && key["status"] !== "ENDED") throw new ShapeError();
          return { chain, symbol: key["symbol"], status: key["status"] };
        })
        .filter((c) => symbol === "" || c.symbol === symbol);
      const selected = ofSymbol.filter((c) => status === "ALL" || c.status === status);
      return {
        inProgressCount: ofSymbol.filter((c) => c.status === "IN_PROGRESS").length,
        endedCount: ofSymbol.filter((c) => c.status === "ENDED").length,
        ...pageInfo(selected.length, page),
        chains: pageSlice(selected, page).map((c) => chainOf(c.chain, args.includeRows === true)),
        suggestions: listOf(take(suggestionData, ["items"])["items"]).map(suggestionOf),
      };
    }),
  }));
}
