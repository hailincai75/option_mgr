/**
 * 被指派、行权、到期作废 3 个写工具的处理逻辑（FEAT-058）。同 tools.ts：只包装现有 REST 接口，不做业务计算或业务校验。
 * 三种记录都不能修改，MCP 也不能删除，所以写请求只发一次，结果不明时明确告诉调用方不要直接重试。
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient } from "./backend.js";
import {
  duplicateFailure,
  failureFromBackend,
  failureText,
  findInAllPages,
  isRecord,
  success,
  type DuplicateCheck,
  type OptionType,
} from "./tools.js";

interface ContractArgs {
  symbol: string;
  expirationDate: string;
  strike: string;
  optionType: OptionType;
  contracts: number;
}

interface StockEventArgs extends ContractArgs {
  accountId: number;
  selectedLots?: { tradeId: number; shares: number }[] | undefined;
  note?: string | undefined;
  allowDuplicate?: boolean | undefined;
}

export interface RecordAssignmentArgs extends StockEventArgs {
  assignmentDate: string;
  assignmentFee?: string | undefined;
}

export interface RecordExerciseArgs extends StockEventArgs {
  exerciseDate: string;
  exerciseFee?: string | undefined;
}

export interface RecordExpirationArgs {
  accountId: number;
  positions: ContractArgs[];
}

/** 规则 7：写请求可能已经到达后端、但没有得到明确结果 */
export const MAY_BE_RECORDED =
  "可能已经记入，不要直接重试；先用 list_option_positions 和 list_stock_positions 核对";

// ---------------------------------------------------------------- 写入（只发一次）

/**
 * 只发一次写请求。结果不明（超时、断线、5xx、不是 JSON）时附上 hint：可能已经写入，不要直接重试，先核对。
 * 拆股 / 零股 / 交割现金（FEAT-060）也用它，各自给出核对用的工具。
 */
export async function writeOnce(
  client: BackendClient,
  path: string,
  accountId: number,
  body: unknown,
  hint: string = MAY_BE_RECORDED,
  method: "POST" | "PUT" = "POST",
): Promise<CallToolResult> {
  const result = await client.request({ method, path, accountId, body });
  if (result.kind === "ok") return success(result.data);
  if (result.kind === "unreachable") {
    // 连接没有建立：后端肯定没收到，用 Q286 的提示
    if (result.notSent) return failureFromBackend(client.baseUrl, result);
    const reason = result.timedOut
      ? `Option Manager 后端没有响应（${client.baseUrl} 超时）`
      : `与 Option Manager 后端的连接中断（${client.baseUrl}）`;
    return failureText(`${reason}。${hint}`);
  }
  const rejected = result.status >= 400 && result.status < 500;
  return failureFromBackend(client.baseUrl, result, rejected ? undefined : hint);
}

// ---------------------------------------------------------------- 防重复（Q313）

type StockEventAction = "ASG" | "EXR";

/**
 * 查同账户、同合约、同类型、同张数的已有记录，不看日期、费用和股票批次。
 * 合约由后端按规范化后的值筛选；某个要素为空时后端不筛选该要素（写接口会拒绝），所以跳过检查。
 */
async function findEventDuplicates(
  client: BackendClient,
  action: StockEventAction,
  args: StockEventArgs,
): Promise<DuplicateCheck> {
  const { symbol, expirationDate, strike, optionType } = args;
  if ([symbol, expirationDate, strike].some((v) => v.trim() === "")) return { kind: "none" };
  return findInAllPages(
    client,
    "/api/option-trades",
    args.accountId,
    { symbol, expirationDate, strike, optionType, action },
    (item) => item["action"] === action && item["contracts"] === args.contracts,
  );
}

function eventSummary(action: StockEventAction, trade: Record<string, unknown>): string {
  const detail = trade[action === "ASG" ? "assignment" : "exercise"];
  const date = isRecord(detail) ? detail[action === "ASG" ? "assignmentDate" : "exerciseDate"] : undefined;
  return (
    `${String(date ?? trade["tradedAtLocal"] ?? "")} ${action === "ASG" ? "被指派" : "行权"} ` +
    `${String(trade["contracts"])} 张 ${String(trade["contractLabel"] ?? "")}`
  );
}

// ---------------------------------------------------------------- 工具

async function recordStockEvent(
  client: BackendClient,
  action: StockEventAction,
  path: string,
  args: StockEventArgs,
  /** 日期和费用（两个接口的字段名不同） */
  fields: Record<string, string | undefined>,
): Promise<CallToolResult> {
  if (!args.allowDuplicate) {
    const dup = await findEventDuplicates(client, action, args);
    if (dup.kind === "failed") return dup.result;
    if (dup.kind === "found") return duplicateFailure(dup.trades, (t) => eventSummary(action, t));
  }
  // 值为 undefined 的字段不会出现在 JSON 里
  return writeOnce(client, path, args.accountId, {
    symbol: args.symbol,
    expirationDate: args.expirationDate,
    strike: args.strike,
    optionType: args.optionType,
    contracts: args.contracts,
    ...fields,
    selectedLots: args.selectedLots,
    note: args.note,
  });
}

export function recordOptionAssignment(client: BackendClient, args: RecordAssignmentArgs): Promise<CallToolResult> {
  return recordStockEvent(client, "ASG", "/api/option-trades/assignments", args, {
    assignmentDate: args.assignmentDate,
    assignmentFee: args.assignmentFee,
  });
}

export function recordOptionExercise(client: BackendClient, args: RecordExerciseArgs): Promise<CallToolResult> {
  return recordStockEvent(client, "EXR", "/api/option-trades/exercises", args, {
    exerciseDate: args.exerciseDate,
    exerciseFee: args.exerciseFee,
  });
}

/** 一律走批量接口（Q312）：全部成功或全部不保存。不查重：作废总是整个持仓，第二次会因没有持仓被后端拒绝 */
export function recordOptionExpiration(client: BackendClient, args: RecordExpirationArgs): Promise<CallToolResult> {
  return writeOnce(client, "/api/option-trades/expirations/batch", args.accountId, { items: args.positions });
}
