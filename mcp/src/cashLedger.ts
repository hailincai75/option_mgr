/**
 * 现金和资金流水（FEAT-072，docs/api/FEAT-072.md）。后端的流水接口只有分页，没有类型和日期筛选：
 * 这里按时间倒序逐页读，读到早于开始日期就停，过滤后再截取一页。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  answer,
  countOf,
  listOf,
  pageInfo,
  pageOf,
  pageSlice,
  perAccount,
  QueryFailure,
  read,
  takeValues,
  type PageArgs,
} from "./accountQueries.js";
import type { BackendClient } from "./backend.js";
import { ShapeError, take } from "./quotes.js";
import { failureText } from "./tools.js";

const CASH_TYPES = ["DEPOSIT", "WITHDRAWAL", "FEE", "DIVIDEND", "INTEREST"] as const;
export const LEDGER_TYPES = [...CASH_TYPES, "TRADE"] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

export interface CashLedgerArgs extends PageArgs {
  accountId?: number | undefined;
  types?: LedgerType[] | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}

/** 后端每页上限，与工具参数 size 无关 */
const READ_SIZE = 100;
export const LEDGER_CHANGED = "读取资金流水时数据有变动，请再调用一次";

interface LedgerRow {
  /** 流水行自己的 id，只用来发现重复读到的行 */
  ledgerId: number;
  date: string;
  type: LedgerType;
  entry: Record<string, unknown>;
}

function rowOf(data: unknown): LedgerRow {
  const row = takeValues(data, [
    "id",
    "sourceId",
    "occurredAtLocal",
    "sourceType",
    "symbol",
    "amount",
    "balanceAfter",
    "description",
    "remark",
  ]);
  const { id, sourceId, occurredAtLocal, sourceType, symbol, amount, balanceAfter, description, remark } = row;
  if (typeof id !== "number" || typeof occurredAtLocal !== "string" || typeof sourceType !== "string") {
    throw new ShapeError();
  }
  const type = CASH_TYPES.find((t) => t === sourceType) ?? "TRADE";
  return {
    ledgerId: id,
    date: occurredAtLocal.slice(0, 10),
    type,
    entry: { id: sourceId, occurredAtLocal, type, sourceType, symbol, amount, balanceAfter, description, note: remark },
  };
}

/** 从最近的一行读到早于 startDate 的那一页（没有 startDate 时读完）。读取途中数据变动时失败，不返回可能漏行的结果 */
async function readLedger(client: BackendClient, accountId: number, startDate: string | undefined): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = [];
  const seen = new Set<number>();
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const data = await read(client, {
      method: "GET",
      path: "/api/cash/ledger",
      accountId,
      query: { page, size: READ_SIZE },
    });
    const items = listOf(take(data, ["items"])["items"]).map(rowOf);
    const totalItems = countOf(data, "totalItems");
    total ??= totalItems;
    if (totalItems !== total) throw new QueryFailure(LEDGER_CHANGED);
    for (const row of items) {
      if (seen.has(row.ledgerId)) throw new QueryFailure(LEDGER_CHANGED);
      seen.add(row.ledgerId);
    }
    rows.push(...items);
    const last = items.at(-1);
    if (last === undefined || page >= countOf(data, "totalPages")) return rows;
    if (startDate !== undefined && last.date < startDate) return rows;
  }
}

/** 真实存在的 YYYY-MM-DD */
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export async function getCashLedger(client: BackendClient, args: CashLedgerArgs): Promise<CallToolResult> {
  // 后端没有这两个参数，格式不对不会被它拒绝，所以在这里校验
  const startDate = args.startDate?.trim() || undefined;
  const endDate = args.endDate?.trim() || undefined;
  for (const [name, value] of Object.entries({ startDate, endDate })) {
    if (value !== undefined && !isDate(value)) return failureText(`${name}：日期格式不正确（YYYY-MM-DD）`);
  }
  if (startDate !== undefined && endDate !== undefined && startDate > endDate) {
    return failureText("开始日期不能晚于结束日期");
  }
  const page = pageOf(args);
  const types: readonly LedgerType[] = args.types ?? CASH_TYPES;

  return answer(client, async () => ({
    ...page,
    accounts: await perAccount(client, args.accountId, async (account) => {
      const [cash, rows] = await Promise.all([
        read(client, { method: "GET", path: "/api/cash/summary", accountId: account.id }),
        readLedger(client, account.id, startDate),
      ]);
      const inRange = rows.filter(
        (r) => (startDate === undefined || r.date >= startDate) && (endDate === undefined || r.date <= endDate),
      );
      const selected = inRange.filter((r) => types.includes(r.type));
      return {
        ...takeValues(cash, ["totalCash", "frozenCash", "availableCash"]),
        ...pageInfo(selected.length, page),
        ...(types.includes("TRADE") ? {} : { tradeRowCount: inRange.filter((r) => r.type === "TRADE").length }),
        entries: pageSlice(selected, page).map((r) => r.entry),
      };
    }),
  }));
}
