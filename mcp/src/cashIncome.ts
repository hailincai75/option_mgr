/**
 * 记录到账的股息 / 利息（FEAT-070，docs/api/FEAT-070.md）。同 tools.ts：只包装现有 REST 接口，不做业务计算或业务校验。
 * 写入结果不明时让调用方用同样的参数再调一次，由查重判断（需求规则 10）；核对已有记录用 cashLedger.ts。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient } from "./backend.js";
import { writeOnce } from "./optionEvents.js";
import { decimalKey } from "./stocks.js";
import { duplicateFailure, findInAllPages, LOCAL_MINUTE, type DuplicateCheck } from "./tools.js";

export type CashIncomeType = "DIVIDEND" | "INTEREST";

export interface RecordCashIncomeArgs {
  accountId: number;
  type: CashIncomeType;
  amount: string;
  receivedAtLocal: string;
  symbol?: string | undefined;
  note?: string | undefined;
  allowDuplicate?: boolean | undefined;
}

export const INCOME_MAY_BE_RECORDED =
  "可能已经记入；用同样的参数再调一次（不加 allowDuplicate），由防重复检查判断";

const DEPOSIT_NOTE = "其中有入金：可能已按入金记录，请到资金页把类型改成股息或利息。";

const TYPE_LABELS: Record<string, string> = { DEPOSIT: "入金", DIVIDEND: "股息", INTEREST: "利息" };

/** 查重要用到的字段都在；缺少时（如旧后端没有 symbol）不能当成没有重复 */
function isLedgerRow(item: Record<string, unknown>): boolean {
  return (
    typeof item["occurredAtLocal"] === "string" &&
    typeof item["amount"] === "string" &&
    typeof item["sourceType"] === "string" &&
    (item["symbol"] === null || typeof item["symbol"] === "string")
  );
}

/**
 * 同账户、同一美东日期、同金额的已有记录：同类型（两边都有标的而且不同的除外），或入金（规则 9）。
 * 金额、时间格式不对，或利息带了标的时一定会被后端拒绝，所以跳过检查，让后端返回它自己的错误。
 */
async function findIncomeDuplicates(client: BackendClient, args: RecordCashIncomeArgs): Promise<DuplicateCheck> {
  const date = LOCAL_MINUTE.exec(args.receivedAtLocal.trim())?.[1];
  const amount = decimalKey(args.amount);
  const symbol = (args.symbol ?? "").trim().toUpperCase();
  if (date === undefined || amount === null || (args.type === "INTEREST" && symbol !== "")) return { kind: "none" };

  const dateOf = (item: Record<string, unknown>) => String(item["occurredAtLocal"]).slice(0, 10);
  return findInAllPages(
    client,
    "/api/cash/ledger",
    args.accountId,
    {},
    (item) =>
      dateOf(item) === date &&
      decimalKey(String(item["amount"])) === amount &&
      (item["sourceType"] === "DEPOSIT" ||
        (item["sourceType"] === args.type && (symbol === "" || !item["symbol"] || item["symbol"] === symbol))),
    {
      isValid: isLedgerRow,
      // 流水按时间倒序：最后一行已早于到账日，后面不会再有当天的
      isLastPage: (items) => dateOf(items[items.length - 1]!) < date,
    },
  );
}

/** 流水行 → 资金记录；id 是资金记录 id（sourceId），与录入时返回的 id 是同一种 */
function digest(item: Record<string, unknown>): Record<string, unknown> {
  return {
    id: item["sourceId"],
    type: item["sourceType"],
    symbol: item["symbol"],
    amount: item["amount"],
    occurredAtLocal: item["occurredAtLocal"],
    note: item["remark"] ?? null,
  };
}

function summary(t: Record<string, unknown>): string {
  return [t["occurredAtLocal"], TYPE_LABELS[String(t["type"])], t["symbol"], t["amount"]].filter(Boolean).join(" ");
}

export async function recordCashIncome(client: BackendClient, args: RecordCashIncomeArgs): Promise<CallToolResult> {
  if (!args.allowDuplicate) {
    const dup = await findIncomeDuplicates(client, args);
    if (dup.kind === "failed") return dup.result;
    if (dup.kind === "found") {
      // 翻页途中有新记录时同一行可能读到两次
      const records = [...new Map(dup.trades.map((item) => [item["sourceId"], digest(item)])).values()];
      return duplicateFailure(records, summary, {
        what: "同一天、同金额的记录",
        idLabel: "资金记录 id",
        other: "另一笔",
        ...(records.some((r) => r["type"] === "DEPOSIT") ? { suffix: DEPOSIT_NOTE } : {}),
      });
    }
  }
  // 值为 undefined 的字段不会出现在 JSON 里
  return writeOnce(
    client,
    "/api/cash/transfers",
    args.accountId,
    {
      type: args.type,
      amount: args.amount,
      occurredAtLocal: args.receivedAtLocal,
      symbol: args.symbol,
      remark: args.note,
    },
    INCOME_MAY_BE_RECORDED,
  );
}
