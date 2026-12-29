/** 任意时间范围按标的的已实现盈亏和股息（FEAT-072，docs/api/FEAT-072.md）：行、次序、合计原样取自后端。 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AnalysisRange } from "./accountPerformance.js";
import { answer, listOf, perAccount, read, takeValues } from "./accountQueries.js";
import type { BackendClient } from "./backend.js";
import { take } from "./quotes.js";

export interface PnlBySymbolArgs {
  accountId?: number | undefined;
  range?: AnalysisRange | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}

const GROUP_FIELDS = ["closedCount", "realizedPnl"] as const;

function split(data: unknown): Record<string, unknown> {
  const { option, stock } = take(data, ["option", "stock"]);
  return { option: takeValues(option, GROUP_FIELDS), stock: takeValues(stock, GROUP_FIELDS) };
}

export async function getPnlBySymbol(client: BackendClient, args: PnlBySymbolArgs): Promise<CallToolResult> {
  // 总是明确发送：后端不带 range 时走旧规则，会接受单独的日期
  const range = args.range ?? "ALL";
  return answer(client, async () => ({
    range,
    accounts: await perAccount(client, args.accountId, async (account) => {
      const data = await read(client, {
        method: "GET",
        path: "/api/pnl-summary",
        accountId: account.id,
        query: { range, startDate: args.startDate, endDate: args.endDate },
      });
      const { period, symbolTable } = take(data, ["period", "symbolTable"]);
      return {
        // 顶层的同名字段是筛选条件，ALL 时为 null
        ...takeValues(period, ["startDate", "endDate"]),
        ...takeValues(data, ["closedCount", "realizedPnlTotal"]),
        ...split(data),
        ...takeValues(data, ["dividends", "interest", "accountFees"]),
        symbols: listOf(symbolTable).map((row) => ({
          ...takeValues(row, ["symbol", "closedCount", "realizedPnl"]),
          ...split(row),
          ...takeValues(row, ["dividends"]),
        })),
      };
    }),
  }));
}
