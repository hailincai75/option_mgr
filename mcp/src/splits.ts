/**
 * 拆股 / 合股试算与记录、零股现金入账、调整后合约的交割现金（FEAT-060，docs/api/FEAT-060.md）。
 * 同 tools.ts：只包装现有 REST 接口（FEAT-028、FEAT-062），不做业务计算或业务校验；后端错误原样返回。
 * 三个写工具都不能修改、删除，写请求只发一次，结果不明时提示先核对再重试（规则 4）。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient } from "./backend.js";
import { writeOnce } from "./optionEvents.js";
import { duplicateFailure, failureFromBackend, findInAllPages, isRecord, success, type OptionType } from "./tools.js";

export interface AdjustedOptionArg {
  expirationDate: string;
  strike: string;
  optionType: OptionType;
  newSymbol: string;
}

export interface PreviewStockSplitArgs {
  accountId: number;
  symbol: string;
  effectiveDate: string;
  ratioOld: number;
  ratioNew: number;
  adjustedOptions?: AdjustedOptionArg[] | undefined;
}

export interface RecordStockSplitArgs extends PreviewStockSplitArgs {
  note?: string | undefined;
  allowDuplicate?: boolean | undefined;
}

export interface RecordFractionalCashArgs {
  accountId: number;
  fractionId: number;
  amount: string;
  cashDate: string;
  note?: string | undefined;
}

export interface SetAdjustedOptionCashArgs {
  accountId: number;
  symbol: string;
  expirationDate: string;
  strike: string;
  optionType: OptionType;
  cashPerContract: string;
}

/** 规则 4 的提示，各写工具给出自己的核对方式 */
export const SPLIT_MAY_BE_RECORDED =
  "可能已经记入，不要直接重试；先用 list_stock_positions 核对（有期权时也用 list_option_positions）";
export const FRACTION_MAY_BE_RECORDED =
  "可能已经记入，不要直接重试；先用 list_stock_positions 核对该零股是否还在待入账";
export const CASH_MAY_BE_SAVED =
  "可能已经保存，不要直接重试；先用 list_option_positions 核对该合约的 deliverableCashPerContract";

const normalize = (s: string) => s.trim().toUpperCase();

function splitBody(args: PreviewStockSplitArgs, note?: string) {
  return {
    symbol: normalize(args.symbol),
    effectiveDate: args.effectiveDate,
    ratioOld: args.ratioOld,
    ratioNew: args.ratioNew,
    note,
    optionAdjustments: args.adjustedOptions?.map((o) => ({
      expirationDate: o.expirationDate,
      strike: o.strike,
      optionType: o.optionType,
      newSymbol: normalize(o.newSymbol),
    })),
  };
}

// ---------------------------------------------------------------- preview_stock_split（只读，Q325）

export async function previewStockSplit(client: BackendClient, args: PreviewStockSplitArgs): Promise<CallToolResult> {
  const result = await client.request({
    method: "POST",
    path: "/api/stock-splits/preview",
    accountId: args.accountId,
    body: splitBody(args),
  });
  if (result.kind !== "ok") return failureFromBackend(client.baseUrl, result);
  return success(result.data);
}

// ---------------------------------------------------------------- record_stock_split（Q326 查重）

function splitOf(item: Record<string, unknown>): Record<string, unknown> {
  return isRecord(item["split"]) ? item["split"] : {};
}

/** existingTrades[] 只列摘要（主会话确认 2026-12-08） */
function splitDigest(item: Record<string, unknown>): Record<string, unknown> {
  const split = splitOf(item);
  return {
    id: item["id"],
    symbol: item["symbol"],
    effectiveDate: item["tradeDate"],
    ratioOld: split["ratioOld"],
    ratioNew: split["ratioNew"],
    ratioLabel: split["ratioLabel"],
    tradedAtLocal: item["tradedAtLocal"],
  };
}

export async function recordStockSplit(client: BackendClient, args: RecordStockSplitArgs): Promise<CallToolResult> {
  const symbol = normalize(args.symbol);
  if (!args.allowDuplicate && symbol !== "") {
    // 同账户、同标的、同比例，不看生效日
    const dup = await findInAllPages(client, "/api/stock-trades", args.accountId, { symbol, type: "SPLIT" }, (item) => {
      const split = splitOf(item);
      return (
        item["type"] === "SPLIT" &&
        item["symbol"] === symbol &&
        split["ratioOld"] === args.ratioOld &&
        split["ratioNew"] === args.ratioNew
      );
    });
    if (dup.kind === "failed") return dup.result;
    if (dup.kind === "found") {
      const digests = dup.trades.map(splitDigest);
      return duplicateFailure(
        digests,
        (t) => `${String(t["symbol"])} ${String(t["ratioLabel"])}，生效日 ${String(t["effectiveDate"])}`,
        {
          what: "相同比例的拆股 / 合股记录",
          idLabel: "记录 id",
          other: "另一次相同比例的拆股 / 合股",
        },
      );
    }
  }
  return writeOnce(client, "/api/stock-splits", args.accountId, splitBody(args, args.note), SPLIT_MAY_BE_RECORDED);
}

// ---------------------------------------------------------------- record_fractional_cash（不查重）

export function recordFractionalCash(client: BackendClient, args: RecordFractionalCashArgs): Promise<CallToolResult> {
  return writeOnce(
    client,
    `/api/stock-splits/${args.fractionId}/fraction-cash`,
    args.accountId,
    { amount: args.amount, receivedDate: args.cashDate, note: args.note },
    FRACTION_MAY_BE_RECORDED,
  );
}

// ---------------------------------------------------------------- set_adjusted_option_cash（不查重）

export function setAdjustedOptionCash(client: BackendClient, args: SetAdjustedOptionCashArgs): Promise<CallToolResult> {
  return writeOnce(
    client,
    "/api/adjusted-contracts/deliverable-cash",
    args.accountId,
    {
      symbol: normalize(args.symbol),
      expirationDate: args.expirationDate,
      strike: args.strike,
      optionType: args.optionType,
      deliverableCashPerContract: args.cashPerContract,
    },
    CASH_MAY_BE_SAVED,
    "PUT",
  );
}
