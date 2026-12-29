/** 到期和指派提醒（FEAT-071，docs/api/FEAT-071.md）：内容、次序、文案都取自后端，只挑选字段。 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { answer, listOf, perAccount, read, takeOrNull, takeValues, textsOf } from "./accountQueries.js";
import type { BackendClient } from "./backend.js";
import { take } from "./quotes.js";

const CONTRACT_FIELDS = [
  "contractLabel",
  "symbol",
  "expirationDate",
  "strike",
  "optionType",
  "direction",
  "contracts",
  "dte",
  "remainingTradingDays",
  "phase",
  "statusLabel",
  "moneyness",
  "moneynessLabel",
] as const;
const QUOTE_FIELDS = ["symbol", "price", "quoteTimeLocal", "stale", "label"] as const;
const SETTLEMENT_FIELDS = ["type", "cashToPay", "shares", "label", "note"] as const;
const COVERAGE_FIELDS = [
  "coveredShares",
  "uncoveredContracts",
  "uncoveredShares",
  "uncoveredShortfallAtLocal",
  "uncoveredShortfallHeldShares",
] as const;

function alertRow(data: unknown): Record<string, unknown> {
  const nested = take(data, ["quote", "settlement", "reasons", "tags"]);
  return {
    ...takeValues(data, CONTRACT_FIELDS),
    quote: takeOrNull(nested["quote"], QUOTE_FIELDS),
    settlement: takeOrNull(nested["settlement"], SETTLEMENT_FIELDS),
    ...takeValues(data, COVERAGE_FIELDS),
    reasons: textsOf(nested["reasons"], "label"),
    tags: textsOf(nested["tags"], "label"),
    ...takeValues(data, ["adjusted", "adjustmentLabel"]),
  };
}

export async function getExpirationAlerts(
  client: BackendClient,
  args: { accountId?: number | undefined },
): Promise<CallToolResult> {
  return answer(client, async () => ({
    accounts: await perAccount(client, args.accountId, async (account) => {
      const data = await read(client, { method: "GET", path: "/api/expiration-alerts", accountId: account.id });
      const body = take(data, ["attention", "upcoming", "unjudged"]);
      return {
        ...takeValues(data, ["asOfLocal", "attentionCount", "upcomingCount"]),
        attention: listOf(body["attention"]).map(alertRow),
        upcoming: listOf(body["upcoming"]).map(alertRow),
        unjudgedLabel: takeValues(body["unjudged"], ["label"])["label"],
      };
    }),
  }));
}
