/** 账户历史表现（FEAT-071，docs/api/FEAT-071.md）：汇总原样取自后端；每日数据倒序后截取一页。 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  answer,
  listOf,
  pageInfo,
  pageOf,
  pageSlice,
  perAccount,
  read,
  takeOrNull,
  takeValues,
  textsOf,
  type PageArgs,
} from "./accountQueries.js";
import type { BackendClient } from "./backend.js";
import { take } from "./quotes.js";
import { failureText } from "./tools.js";

export const ANALYSIS_RANGES = [
  "LAST_1_MONTH",
  "LAST_3_MONTHS",
  "THIS_YEAR",
  "LAST_12_MONTHS",
  "ALL",
  "CUSTOM",
] as const;
export type AnalysisRange = (typeof ANALYSIS_RANGES)[number];

export interface AccountPerformanceArgs extends PageArgs {
  accountId?: number | undefined;
  range?: AnalysisRange | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  includeDaily?: boolean | undefined;
}

const DAY_FIELDS = ["date", "status", "totalValue", "netInvested", "cumulativePnl"] as const;
const SOURCE_FIELDS = ["realizedPnl", "unrealizedPnlChange", "pnl"] as const;

function breakdownOf(value: unknown): Record<string, unknown> | null {
  if (value === null) return null;
  const sources = take(value, ["stock", "option", "total"]);
  return {
    stock: takeValues(sources["stock"], SOURCE_FIELDS),
    option: takeValues(sources["option"], SOURCE_FIELDS),
    total: takeValues(sources["total"], SOURCE_FIELDS),
    // total.pnl（= rangePnl）已包含这五项。unclassified 正常为 null；有值而不带出时，各项之和会与 total.pnl 对不上
    ...takeValues(value, ["dividends", "interest", "accountFees", "pendingFraction", "unclassified"]),
  };
}

export async function getAccountPerformance(
  client: BackendClient,
  args: AccountPerformanceArgs,
): Promise<CallToolResult> {
  const includeDaily = args.includeDaily === true;
  if (!includeDaily && (args.page !== undefined || args.size !== undefined)) {
    return failureText("page、size 只用于每日数据，请同时传 includeDaily: true");
  }
  const page = pageOf(args);
  const range = args.range ?? "ALL";
  return answer(client, async () => ({
    range,
    ...(includeDaily ? page : {}),
    accounts: await perAccount(client, args.accountId, async (account) => {
      const data = await read(client, {
        method: "GET",
        path: "/api/account-value-history",
        accountId: account.id,
        query: { range, startDate: args.startDate, endDate: args.endDate },
      });
      const { summary, points } = take(data, ["summary", "points"]);
      const { latest, breakdown } = take(summary, ["latest", "breakdown"]);
      const days = listOf(points).toReversed();
      return {
        ...takeValues(data, ["startDate", "endDate"]),
        latest: takeOrNull(latest, DAY_FIELDS),
        ...takeValues(summary, ["rangePnl", "rangePnlFromDate", "rangePnlToDate"]),
        breakdown: breakdownOf(breakdown),
        ...takeValues(summary, ["valuedCount", "estimatedCount", "gapCount"]),
        ...(includeDaily
          ? {
              ...pageInfo(days.length, page),
              days: pageSlice(days, page).map((d) => ({
                ...takeValues(d, DAY_FIELDS),
                reasons: textsOf(take(d, ["reasons"])["reasons"], "message"),
              })),
            }
          : {}),
      };
    }),
  }));
}
