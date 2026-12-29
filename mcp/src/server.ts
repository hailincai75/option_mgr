/**
 * MCP server：注册 26 个工具（FEAT-053 账户与期权 4 个，FEAT-055 股票 4 个，FEAT-056 报价与未实现盈亏 2 个，FEAT-057 周期盈亏 1 个，
 * FEAT-058 被指派 / 行权 / 作废 3 个，FEAT-060 拆股 / 合股、零股入账、交割现金 4 个，FEAT-070 股息 / 利息 1 个，
 * FEAT-071 到期提醒、展期链、账户表现 3 个，FEAT-072 交易、平仓、资金流水、按标的的盈亏 4 个）。
 * 只在 Option Manager 里记账和查看，不向任何券商下单。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { CallToolResult, ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ANALYSIS_RANGES, getAccountPerformance } from "./accountPerformance.js";
import { BackendClient, type FetchLike } from "./backend.js";
import { recordCashIncome } from "./cashIncome.js";
import { getCashLedger, LEDGER_TYPES } from "./cashLedger.js";
import { resolveApiUrl } from "./config.js";
import { getExpirationAlerts } from "./expirationAlerts.js";
import { recordOptionAssignment, recordOptionExercise, recordOptionExpiration } from "./optionEvents.js";
import { getPeriodPnl } from "./periodPnl.js";
import { getPnlBySymbol } from "./pnlBySymbol.js";
import { getUnrealizedPnl, REFRESH_TIMEOUT_MS, refreshQuotes } from "./quotes.js";
import { listRollChains, ROLL_STATUSES } from "./rollChains.js";
import { previewStockSplit, recordFractionalCash, recordStockSplit, setAdjustedOptionCash } from "./splits.js";
import { listStockPositions, recordStockBuy, recordStockSell, recordStockTransferIn } from "./stocks.js";
import { listClosedTrades, listTrades } from "./tradeRecords.js";
import { failureText, listAccounts, listOptionPositions, recordOptionClose, recordOptionOpen } from "./tools.js";

export const SERVER_NAME = "option-manager";
export const SERVER_VERSION = "0.0.1";

export interface CreateServerOptions {
  /** OPTIONMGR_API_URL 的值（未设置为 undefined） */
  apiUrl?: string | undefined;
  /** 测试时注入模拟 HTTP */
  fetch?: FetchLike;
  timeoutMs?: number;
}

const COMMON_NOTE =
  "本工具只在本机 Option Manager 里记账（与网页录入相同），不连接券商、不下任何真实订单。";
const TIME_NOTE =
  "tradedAtLocal 是美东（America/New_York）本地时间，格式 YYYY-MM-DDTHH:mm，不带时区、没有默认值；" +
  "用户给的时间不是美东时间时先换算，并向用户确认。";
const AMOUNT_NOTE =
  "金额和行权价一律用字符串（如 \"120.35\"、\"50\"），原样交给后端；netAmount 是含手续费的净额，只填正数，方向由 action 决定。";
const CONFIRM_NOTE = "调用前先向用户完整复述这笔交易（账户、方向、张数、合约、净额、美东时间），用户确认后再调用。";
const ACCOUNT_NOTE = "accountId 必须先用 list_accounts 查到（整数 id，不支持账户名或 ALL）。";
const DUP_NOTE =
  "防重复：同账户、同合约、同方向、同张数、同净额、同一分钟已有记录时不录入并返回已有交易 id（code DUPLICATE_SUSPECTED）；" +
  "确认是另一笔相同交易时才加 allowDuplicate: true。";
const ERROR_NOTE =
  "后端拒绝时工具返回失败，内容是后端原样的 httpStatus、code、message（中文原因）、details，请把原因转述给用户。";

// ---------------------------------------------------------------- 股票工具的说明（FEAT-055 规则 5）：每个写工具自带它需要的全部内容

const STOCK_BUY_OR_TRANSFER_NOTE =
  "【买入还是转入】买入（record_stock_buy）= 用本账户的现金买的，会扣现金；" +
  "转入（record_stock_transfer_in）= 开始使用 Option Manager 之前就持有的股票（期初持仓），不动现金。分不清时先问用户，不要猜。";
const STOCK_ASSIGNMENT_NOTE =
  "【被指派 / 行权的股票不要录】put 被指派、call 行权得到的股票，以及 call 被指派、put 行权交出的股票，" +
  "由 Option Manager 的被指派 / 行权记录自动生成，用本工具再录一次会重复计算；" +
  "遇到时不要调用本工具，改用 record_option_assignment（被指派）或 record_option_exercise（行权）记录那笔期权。" +
  "例外：期权本身发生在开始使用 Option Manager 之前、系统里没有它的记录，这样得到且仍持有的股票用转入（record_stock_transfer_in）。";
const STOCK_CHECK_POSITIONS_NOTE =
  "【先查持仓】录入前先调 list_stock_positions，看这些股票是否已在持仓里" +
  "（批次类型 ASSIGN_BUY = 被指派得到，EXERCISE_BUY = 行权得到）。";
const stockAmountNote = (meaning: string) =>
  `【金额是总额，不是每股价格】amount = ${meaning}，填正数，用字符串。` +
  '例：买 200 股、每股 7.50、手续费 0.65 → "1500.65"，不是 "7.50"。用户只给每股价格时，先算出总额并向用户确认。';
const stockConfirmNote = (fields: string) => `调用前先向用户完整复述这笔记录（${fields}），用户确认后再调用。`;
const stockDupNote = (rule: string) =>
  `防重复：同账户、同标的、同类型、同股数、同金额${rule}已有记录时不录入并返回已有记录 id（code DUPLICATE_SUSPECTED）；` +
  "先向用户确认是另一笔相同的交易，才加 allowDuplicate: true。";

// ---------------------------------------------------------------- 被指派 / 行权 / 作废的说明（FEAT-058 规则 8 的 a–k）
// 每个工具自带它需要的全部内容。有的客户端会截断过长的说明（Claude Code 约 2048 个字符），所以每个工具的说明要短于它，
// 防止记错类型的内容（a、b、d、c）放在最前面。

/** a–d：三个工具都适用 */
const EVENT_OUTCOME_NOTES =
  "【结果由用户或券商确认】只有用户明确说了（或给出券商记录）是被指派、行权还是作废，才能调用；" +
  "不得根据行情、行权价或「已到期」自行推断。用户只说「到期了」时，先问是哪一种结果。" +
  "标的价只能用来提醒：看起来是实值却要记作废时，先请用户再核对券商。" +
  "【等券商结果】到期当晚券商可能还没出结果。空头实值期权到期通常会被指派，多头实值期权到期通常会被自动行权，都不是作废。" +
  "【该用哪个】空头被对方行权 = 被指派（record_option_assignment）；多头自己行权（含自动行权）= 行权（record_option_exercise）；" +
  "没有任何股票交割 = 作废（record_option_expiration）。在市场上买回 / 卖出是平仓，用 record_option_close。" +
  "【记错的后果】三种记录都不能修改，本 MCP 也不能删除；记错只能请用户到网页交易列表删除后重记。";

/** 规则 7 */
const EVENT_UNCERTAIN_NOTE =
  "超时或 5xx 时可能已经记入，不要直接重试；先用 list_option_positions 和 list_stock_positions 核对。";
const EVENT_ERROR_NOTE = "后端拒绝时返回它的 code 和中文 message，请转述原因。";

/** e–k：被指派与行权只有用词、字段名和买卖方向不同 */
function stockEventNotes(e: {
  /** 被指派 / 行权 */
  label: string;
  feeLabel: string;
  /** 得到股票 / 交出股票的期权类型 */
  receive: "put" | "call";
  deliver: "put" | "call";
  choices: string;
  dateField: string;
  feeField: string;
  resultField: string;
}): string {
  return (
    `【股票和现金自动生成】${e.receive} ${e.label}得到股票，${e.deliver} ${e.label}交出股票，都由本记录自动生成。` +
    "不要再用 record_stock_buy / record_stock_sell / record_stock_transfer_in 录一次。" +
    `【日期】${e.dateField} 填实际${e.label}的美东日期，不是券商入账或交收的日期；` +
    "到期时发生的填到期日（周五到期、周末或周一才看到，仍填周五）。日期是今天时，美东 16:00 起才能记。" +
    `【张数】先调 list_option_positions，从 ${e.choices} 中选。` +
    `同一合约一部分${e.label}、其余作废时，先记${e.label}，再记作废；反过来作废会清掉全部。` +
    `【费用】券商收了${e.feeLabel}才填 ${e.feeField}；没有就省略（按 0.00）。不知道时先问。` +
    `【股票批次】只有 ${e.deliver} ${e.label}可带 selectedLots。该标的有多个批次时，先用 list_stock_positions 列给用户，` +
    "问用哪个批次；用户说默认就不传（FIFO）。股票不足被拒时，不要为了通过而补录股票，先与用户核对。" +
    `【复述】调用前复述账户、类型（${e.label}）、合约、张数、日期、费用，以及将买入 / 交出的股数和批次；用户确认后再调用。` +
    `【结果怎么读】realizedPnl 是该期权的已实现盈亏（被覆盖开仓批次的开仓净额之和，含手续费）；权利金不计入股票成本或卖出实收，股票成本 = 行权价 × 股数 + 费用，卖出实收 = 行权价 × 股数 − 费用。向用户报告 ${e.resultField} 中的：` +
    `得到股票（${e.receive}）—— 股数 shares、成本 stockCost、每股成本 stockCostPerShare；` +
    `交出股票（${e.deliver}）—— 实收 proceeds、成本 soldCost、股票已实现 stockRealizedPnl、所用批次 soldLots 和 lotMode；` +
    "以及现金变化 cashChange、冻结变化 frozenChange（负数 = 释放）。" +
    `【防重复】同账户、同合约、同张数已有${e.label}记录时（不看日期、费用、批次）不写入，返回 DUPLICATE_SUSPECTED；` +
    "用户确认是另一笔，才加 allowDuplicate: true。"
  );
}

// ---------------------------------------------------------------- 报价与盈亏工具（FEAT-056 规则 6）

// ---------------------------------------------------------------- 拆股 / 合股、零股、交割现金（FEAT-060 规则 5 的 a–j）
// 每个工具自带它需要的全部内容，各短于 2048 个字符。

/** a、b */
const SPLIT_RATIO_NOTE =
  "【比例和生效日来自用户或券商】ratioOld、ratioNew、effectiveDate 只能用用户说的或券商记录里的，" +
  "不得根据行情、新闻或股价变化推测；缺了先问。" +
  "【比例方向】旧 : 新，每 ratioOld 股变成 ratioNew 股：8 并 1 → ratioOld 8、ratioNew 1；1 拆 2 → ratioOld 1、ratioNew 2。" +
  "复述时说成「每 8 股变 1 股」。";
/** g */
const SPLIT_DATE_ACCOUNT_NOTE =
  "【生效日与账户】effectiveDate 是券商公告的生效日（美东 YYYY-MM-DD），不是入账日；每个账户分别记。";
/** c */
const SPLIT_PREVIEW_FIRST_NOTE =
  "【先试算再记录】先调 preview_stock_split，把调整后股数 sharesAfter 和零股告诉用户，请用户与券商显示的新股数核对；" +
  "一致后复述账户、标的、生效日、比例和期权新代码，用户确认后再调 record_stock_split。";
/** h */
const SPLIT_OPTIONS_NOTE =
  "【期权】options[] 列出的每个未平期权会移除旧合约（已实现恒为 0.00），开仓时间、开仓净额（含手续费）、冻结原样结转到调整后合约。" +
  "新代码（如 ZEXA1）必须由用户按券商显示提供并确认，不得自行编造，newSymbolDefault 只是预填；复述时逐个列出旧合约 → 新代码。" +
  "不要为了录入先平仓或作废旧期权。券商显示的调整后合约价格 / 市值是占位数字，不要据此设手动 mark。";
/** d */
const SPLIT_FRACTION_LATER_NOTE =
  "【零股不在此时填】记录后零股挂为待现金入账；现金到账、用户告诉金额后再用 record_fractional_cash。";
/** f */
const SPLIT_NO_SUBSTITUTE_NOTE =
  "【不要用别的工具代替】不要用 record_stock_buy / record_stock_sell / record_stock_transfer_in 记股数变化或零股，" +
  "也不要用入金或股息记零股现金，否则重复计算。";
/** i */
const SPLIT_IRREVERSIBLE_NOTE =
  "【记错的后果】本 MCP 不能修改或删除，只能请用户到网页处理（拆股只能删最近一次）。";
const SPLIT_ERROR_NOTE = "后端拒绝时返回它的 httpStatus、code 和中文 message，请转述原因。";

const NO_ORDER_NOTE = "本工具不连接券商、不下任何真实订单。";
const USE_PNL_NOTE = "看价格和盈亏用 get_unrealized_pnl。";
/** FEAT-071 规则 8（Q372 B） */
const CHECK_ALERTS_NOTE =
  "本次对话还没查过到期提醒时，顺便调一次 get_expiration_alerts，有需关注的就告诉用户；每次对话最多一次。";

const STRING_AMOUNT = (label: string) => ({ error: `${label}请用字符串（如 "120.35"），不要用数字` });

const accountId = z
  .number({ error: "accountId 必须是整数账户 id（先用 list_accounts 查）" })
  .int({ error: "accountId 必须是整数账户 id（先用 list_accounts 查）" })
  .describe("账户 id（整数），先用 list_accounts 查");

const optionalAccountId = accountId.optional().describe("账户 id（整数，用 list_accounts 查），可选；不传 = 所有账户");
/** 默认值（1 / 20）在处理函数里给，这样才分得清有没有传 */
const pageFields = {
  page: z
    .number({ error: "page 请用从 1 开始的整数" })
    .int({ error: "page 请用从 1 开始的整数" })
    .min(1, { error: "page 请用从 1 开始的整数" })
    .optional()
    .describe("第几页，默认 1；对每个账户分别计算"),
  size: z
    .number({ error: "size 请用 1 到 100 的整数" })
    .int({ error: "size 请用 1 到 100 的整数" })
    .min(1, { error: "size 请用 1 到 100 的整数" })
    .max(100, { error: "size 请用 1 到 100 的整数" })
    .optional()
    .describe("每页条数，默认 20，最多 100"),
};
const rangeFields = {
  range: z
    .enum(ANALYSIS_RANGES, { error: `range 只能是 ${ANALYSIS_RANGES.join("、")}` })
    .optional()
    .describe("时间范围，默认 ALL；CUSTOM 时至少填 startDate、endDate 之一"),
  startDate: z
    .string({ error: "startDate 请用字符串 YYYY-MM-DD（美东日期）" })
    .optional()
    .describe("只用于 CUSTOM：开始日期（含），美东 YYYY-MM-DD"),
  endDate: z
    .string({ error: "endDate 请用字符串 YYYY-MM-DD（美东日期）" })
    .optional()
    .describe("只用于 CUSTOM：结束日期（含），美东 YYYY-MM-DD"),
};

/** 不限范围类型的日期筛选（FEAT-072） */
const dateFilter = (field: string, label: string) =>
  z
    .string({ error: `${field} 请用字符串 YYYY-MM-DD（美东日期）` })
    .optional()
    .describe(`可选，${label}（含），美东 YYYY-MM-DD；可只填一端`);
const recordFilters = {
  symbol: z
    .string({ error: "symbol 请用字符串" })
    .optional()
    .describe("可选，只看该标的（大小写不敏感）；查 ZEXA 会带出 ZEXA1"),
  startDate: dateFilter("startDate", "开始日期"),
  endDate: dateFilter("endDate", "结束日期"),
};

const contractFields = {
  symbol: z.string({ error: "symbol 请用字符串" }).describe("标的，如 IXQZ（大小写不敏感）"),
  expirationDate: z.string({ error: "expirationDate 请用字符串 YYYY-MM-DD" }).describe("到期日 YYYY-MM-DD"),
  strike: z.string(STRING_AMOUNT("行权价")).describe("行权价，字符串，如 \"50\"、\"12.5\""),
  optionType: z.enum(["CALL", "PUT"]).describe("CALL 或 PUT"),
};
const contractShape = { accountId, ...contractFields };
const contracts = (hint: string) =>
  z.number({ error: "contracts 请用整数" }).int({ error: "contracts 请用整数" }).describe(hint);

const netAmount = z
  .string(STRING_AMOUNT("金额"))
  .describe("含手续费的净额，字符串，只填正数（卖出 = 扣手续费后实收，买入 = 含手续费实付）");
const tradedAtLocal = z
  .string({ error: "tradedAtLocal 请用字符串 YYYY-MM-DDTHH:mm（美东时间）" })
  .describe("成交时间，美东本地时间 YYYY-MM-DDTHH:mm（不带时区）");
const note = z.string({ error: "note 请用字符串" }).optional().describe("备注（可选）");
const allowDuplicate = z
  .boolean()
  .optional()
  .describe("默认 false。只有确认是另一笔完全相同的交易时才传 true，跳过防重复检查");

const stockSymbol = z.string({ error: "symbol 请用字符串" }).describe("标的，如 QRTV（大小写不敏感）");
const stockShares = z.number({ error: "shares 请用整数" }).int({ error: "shares 请用整数" });
const stockAmount = (meaning: string) =>
  z.string(STRING_AMOUNT("金额")).describe(`${meaning}，字符串，只填正数，如 "1500.65"；是总额，不是每股价格`);

/**
 * 股票写工具不接受未知参数：否则写错的参数名（如把 selectedLots 写成 lotTradeIds）会被静默忽略、变成 FIFO 卖出。
 * 报价与盈亏工具同样：给 refresh_quotes 传 symbol 或 accountId 会报错，以免调用方误以为只刷新了一部分。
 */
const strict = <T extends z.ZodRawShape>(shape: T) =>
  z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys" ? `本工具没有这些参数：${(issue.keys as string[]).join("、")}` : undefined,
  });

/** 指定股票批次：卖出、call 被指派、put 行权共用 */
const selectedLots = (description: string) =>
  z
    .array(
      strict({
        tradeId: z
          .number({ error: "tradeId 请用整数" })
          .int({ error: "tradeId 请用整数" })
          .describe("批次的股票记录 id（list_stock_positions 的 lots[].tradeId）"),
        shares: stockShares.describe("从该批次卖出的股数（整数）"),
      }),
      { error: "selectedLots 请用数组 [{tradeId, shares}]" },
    )
    .optional()
    .describe(description);

const eventDate = (field: string, label: string) =>
  z
    .string({ error: `${field} 请用字符串 YYYY-MM-DD（美东日期）` })
    .describe(`实际${label}的美东日期 YYYY-MM-DD；到期时发生的填到期日`);
const eventFee = (label: string) =>
  z.string(STRING_AMOUNT("金额")).optional().describe(`可选：${label}，字符串，如 "5.00"；没有就省略（按 0.00）`);

const ratio = (field: string, meaning: string) =>
  z
    .number({ error: `${field} 请用整数（如 8），不要用字符串` })
    .int({ error: `${field} 请用整数（如 8），不要用字符串` })
    .describe(meaning);

const splitShape = {
  accountId,
  symbol: stockSymbol,
  effectiveDate: z
    .string({ error: "effectiveDate 请用字符串 YYYY-MM-DD（美东日期）" })
    .describe("券商公告的生效日，美东日期 YYYY-MM-DD"),
  ratioOld: ratio("ratioOld", "旧 : 新 的旧，整数：每 ratioOld 股变成 ratioNew 股（8 并 1 → 8）"),
  ratioNew: ratio("ratioNew", "旧 : 新 的新，整数（8 并 1 → 1；1 拆 2 → 2）"),
  adjustedOptions: z
    .array(
      strict({
        expirationDate: contractFields.expirationDate,
        strike: contractFields.strike,
        optionType: contractFields.optionType,
        newSymbol: z
          .string({ error: "newSymbol 请用字符串" })
          .describe("券商显示的调整后合约代码，如 ZEXA1；由用户提供，不得编造，不能为空"),
      }),
      { error: "adjustedOptions 请用数组 [{expirationDate, strike, optionType, newSymbol}]" },
    )
    .optional(),
};

const PROGRESS_INTERVAL_MS = 10_000;

/**
 * 等待期间每 10 秒发一次进度通知（客户端给了 progressToken 才发）。
 * 客户端自己的请求超时可能短于 120 秒（SDK 默认 60 秒）；收到进度会重新计时的客户端就不会先超时。
 */
async function withProgress<T>(
  extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
  message: string,
  run: () => Promise<T>,
): Promise<T> {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return run();
  let elapsed = 0;
  const timer = setInterval(() => {
    if (extra.signal.aborted) return;
    elapsed += PROGRESS_INTERVAL_MS;
    extra
      .sendNotification({
        method: "notifications/progress",
        params: { progressToken, progress: elapsed / 1000, total: REFRESH_TIMEOUT_MS / 1000, message },
      })
      .catch(() => undefined); // 进度发不出去不影响刷新结果
  }, PROGRESS_INTERVAL_MS);
  try {
    return await run();
  } finally {
    clearInterval(timer);
  }
}

export function createServer(options: CreateServerOptions = {}): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const config = resolveApiUrl(options.apiUrl);
  const client = config.ok
    ? new BackendClient({
        baseUrl: config.baseUrl,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      })
    : null;

  const withClient = async (run: (c: BackendClient) => Promise<CallToolResult>): Promise<CallToolResult> =>
    client ? run(client) : failureText(config.ok ? "" : config.message);

  server.registerTool(
    "list_accounts",
    {
      title: "列出 Option Manager 账户",
      description:
        "列出 Option Manager 里的全部账户（id、name），顺序同后端。录入或查询前先用它取得 accountId。" + COMMON_NOTE,
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => withClient((c) => listAccounts(c)),
  );

  server.registerTool(
    "list_option_positions",
    {
      title: "查看某账户的期权持仓与批次",
      description:
        "列出某账户当前的期权持仓（含已过期未处理的），每个持仓带合约、方向（direction SHORT/LONG）、张数、closeAction（BTC/STC）、" +
        "到期状态，以及每个开仓批次 lots[]（tradeId、action、tradedAtLocal 美东时间、remainingContracts、remainingNetAmount、" +
        "remainingFrozen、closeDefault）。平仓指定批次前先用它查 tradeId。" +
        "记录被指派 / 行权 / 作废前也先用它查：assignable / exercisable / expirable（现在能否记录）、" +
        "assignChoices / exerciseChoices（可记的张数 contracts 和对应股数 shares）、expiryContracts（作废张数）、" +
        "assignmentDateMax / exerciseDateMax（最晚可填的日期）、expiryPending（已到期、美东 17:30 前还不能作废）。" +
        "这些只说明能不能记录，不说明实际结果；实际结果要由用户或券商确认。不含行情、Greeks、未实现盈亏。" +
        "averageNetPerContract 是每张平均开仓净额。" +
        "adjusted 为 true 的是拆股 / 合股调整后的合约（如 ZEXA1）：每张交割 deliverableSharesPerContract 股 deliverableSymbol " +
        "加 deliverableCashPerContract 现金（null = 未定，deliverableCashPending 为 true），不能记被指派 / 行权，到期作废或平仓照常；" +
        "交割现金公告后用 set_adjusted_option_cash 设置。它的批次 action 为 SPLIT_OPEN，carriedFrom 是原开仓批次，tradedAtLocal 是原开仓时间。" +
        "symbol 过滤也匹配 deliverableSymbol（查 ZEXA 会带出 ZEXA1）。" +
        USE_PNL_NOTE +
        ACCOUNT_NOTE +
        CHECK_ALERTS_NOTE +
        COMMON_NOTE,
      inputSchema: {
        accountId,
        symbol: z.string({ error: "symbol 请用字符串" }).optional().describe("可选，只看该标的（大小写不敏感）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => listOptionPositions(c, args)),
  );

  server.registerTool(
    "record_option_open",
    {
      title: "在 Option Manager 记录一笔开仓（STO / BTO）",
      description:
        "在 Option Manager 记录一笔期权开仓：STO 卖出开仓 / BTO 买入开仓。" +
        COMMON_NOTE +
        CONFIRM_NOTE +
        ACCOUNT_NOTE +
        TIME_NOTE +
        AMOUNT_NOTE +
        "multiplier 可省略（后端默认 100）。成功时返回后端的交易记录（id、accountName、contractLabel、cashChange、frozenChange、tradedAtLocal 等）。" +
        DUP_NOTE +
        ERROR_NOTE,
      inputSchema: {
        ...contractShape,
        action: z.enum(["STO", "BTO"]).describe("STO 卖出开仓 / BTO 买入开仓"),
        contracts: z
          .number({ error: "contracts 请用整数" })
          .int({ error: "contracts 请用整数" })
          .describe("张数（整数）"),
        netAmount,
        tradedAtLocal,
        multiplier: z
          .number({ error: "multiplier 请用整数" })
          .int({ error: "multiplier 请用整数" })
          .optional()
          .describe("合约乘数（可选，缺省 100）"),
        note,
        allowDuplicate,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordOptionOpen(c, args)),
  );

  server.registerTool(
    "record_option_close",
    {
      title: "在 Option Manager 记录一笔平仓（BTC / STC）",
      description:
        "在 Option Manager 记录一笔期权平仓：BTC 买入平仓（平空头）/ STC 卖出平仓（平多头）。必须整笔平掉一笔或几笔开仓批次，不能部分平仓。" +
        "被指派、行权、作废不要用平仓记录，用对应的工具（record_option_assignment / record_option_exercise / record_option_expiration）。" +
        "两种模式：(1) 指定批次：传 lotTradeIds（开仓交易 id 数组，先用 list_option_positions 查 lots[].tradeId），contracts 可省略；" +
        "(2) 不传 lotTradeIds = 按 FIFO 从最早的批次平，此时 contracts 必填。" +
        COMMON_NOTE +
        CONFIRM_NOTE +
        ACCOUNT_NOTE +
        TIME_NOTE +
        AMOUNT_NOTE +
        "成功时返回后端的交易记录（含 coveredLots、realizedPnl、frozenChange）。" +
        DUP_NOTE +
        ERROR_NOTE,
      inputSchema: {
        ...contractShape,
        action: z.enum(["BTC", "STC"]).describe("BTC 买入平仓 / STC 卖出平仓"),
        lotTradeIds: z
          .array(z.number({ error: "lotTradeIds 请用整数数组" }).int({ error: "lotTradeIds 请用整数数组" }), {
            error: "lotTradeIds 请用整数数组",
          })
          .optional()
          .describe("可选：要平掉的开仓批次的交易 id（指定批次模式）"),
        contracts: z
          .number({ error: "contracts 请用整数" })
          .int({ error: "contracts 请用整数" })
          .optional()
          .describe("张数（整数）。不传 lotTradeIds 时必填"),
        netAmount,
        tradedAtLocal,
        note,
        allowDuplicate,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordOptionClose(c, args)),
  );

  server.registerTool(
    "record_option_assignment",
    {
      title: "在 Option Manager 记录空头期权被指派",
      description:
        "在 Option Manager 记录空头 put / call 被指派。" +
        COMMON_NOTE +
        EVENT_OUTCOME_NOTES +
        stockEventNotes({
          label: "被指派",
          feeLabel: "指派费",
          receive: "put",
          deliver: "call",
          choices: "assignChoices",
          dateField: "assignmentDate",
          feeField: "assignmentFee",
          resultField: "assignment",
        }) +
        EVENT_UNCERTAIN_NOTE +
        EVENT_ERROR_NOTE,
      inputSchema: strict({
        ...contractShape,
        contracts: contracts("被指派张数（整数），从 list_option_positions 的 assignChoices 中选"),
        assignmentDate: eventDate("assignmentDate", "被指派"),
        assignmentFee: eventFee("指派费"),
        selectedLots: selectedLots("可选，只用于 call 被指派：交出哪些股票批次、每批多少股，合计必须等于交出的股数。不传 = FIFO"),
        note,
        allowDuplicate,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordOptionAssignment(c, args)),
  );

  server.registerTool(
    "record_option_exercise",
    {
      title: "在 Option Manager 记录多头期权行权",
      description:
        "在 Option Manager 记录多头 call / put 行权。" +
        COMMON_NOTE +
        EVENT_OUTCOME_NOTES +
        stockEventNotes({
          label: "行权",
          feeLabel: "行权费",
          receive: "call",
          deliver: "put",
          choices: "exerciseChoices",
          dateField: "exerciseDate",
          feeField: "exerciseFee",
          resultField: "exercise",
        }) +
        EVENT_UNCERTAIN_NOTE +
        EVENT_ERROR_NOTE,
      inputSchema: strict({
        ...contractShape,
        contracts: contracts("行权张数（整数），从 list_option_positions 的 exerciseChoices 中选"),
        exerciseDate: eventDate("exerciseDate", "行权"),
        exerciseFee: eventFee("行权费"),
        selectedLots: selectedLots("可选，只用于 put 行权：交出哪些股票批次、每批多少股，合计必须等于交出的股数。不传 = FIFO"),
        note,
        allowDuplicate,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordOptionExercise(c, args)),
  );

  server.registerTool(
    "record_option_expiration",
    {
      title: "在 Option Manager 记录期权到期作废",
      description:
        "在 Option Manager 记录同一账户一个或多个期权持仓到期作废（空头、多头都可以）：全部成功或全部不保存。" +
        COMMON_NOTE +
        EVENT_OUTCOME_NOTES +
        "【没有股票】作废不产生股票和现金；有股票交割就不是作废。" +
        "【时间】没有日期参数，固定记在到期日美东 16:00；到期日美东 17:30 起才能记。" +
        "【张数】作废总是整个持仓：先调 list_option_positions，contracts 填该持仓的 expiryContracts。" +
        "同一合约一部分被指派 / 行权、其余作废时，先记被指派 / 行权，再记作废；反过来作废会清掉全部。" +
        "【复述】调用前复述账户、类型（到期作废），并逐个列出持仓的合约、方向和张数；用户确认后再调用。" +
        "【结果怎么读】向用户报告 expirations[] 中每个持仓的已实现盈亏 realizedPnl，以及合计 realizedPnlTotal；" +
        "现金变化 cashChange（作废为 0.00）、冻结变化 frozenChange 和合计 frozenChangeTotal（负数 = 释放）。" +
        "被拒绝时 failures[] 逐个列出不能作废的持仓和原因，所有持仓都没有记入。" +
        EVENT_UNCERTAIN_NOTE +
        EVENT_ERROR_NOTE,
      inputSchema: strict({
        accountId,
        positions: z
          .array(
            strict({
              ...contractFields,
              contracts: contracts("作废张数（整数），填 list_option_positions 的 expiryContracts"),
            }),
            { error: "positions 请用数组 [{symbol, expirationDate, strike, optionType, contracts}]" },
          )
          .describe("要作废的持仓，至少 1 项，同一合约只能出现一次"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordOptionExpiration(c, args)),
  );

  server.registerTool(
    "list_stock_positions",
    {
      title: "查看某账户的股票持仓与批次",
      description:
        "列出某账户当前的股票持仓：symbol、shares 持股、coveredShares 被 call 覆盖的股数、availableShares 可卖股数、totalCost、averageCost，" +
        "以及每个批次 lots[]（FIFO 顺序：tradeId、type、tradedAtLocal 美东时间、tradeDate 转入日期、originalShares、remainingShares、" +
        "originalCost、remainingCost、note）。批次类型 type：BUY 买入、TRANSFER_IN 转入、ASSIGN_BUY 被指派得到、EXERCISE_BUY 行权得到。" +
        "记录任何股票买入、卖出、转入前先用它看这些股票是否已在持仓里；卖出指定批次前用它查 tradeId。不含行情、市值、未实现盈亏。" +
        "拆股 / 合股：pendingFractions[] 是待现金入账的零股（splitTradeId 即 record_fractional_cash 的 fractionId、effectiveDate、ratioLabel、" +
        "fractionalShares、cost），批次 splitAdjustments[] 是它经历的调整（ratioLabel、effectiveDate、sharesBefore → sharesAfter）。" +
        "originalShares 是录入时的股数，有调整信息时以 remainingShares 为准；待入账零股不算持股，现金到账后用 record_fractional_cash 入账。" +
        USE_PNL_NOTE +
        ACCOUNT_NOTE +
        COMMON_NOTE,
      inputSchema: {
        accountId,
        symbol: z.string({ error: "symbol 请用字符串" }).optional().describe("可选，只看该标的（大小写不敏感）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => listStockPositions(c, args)),
  );

  server.registerTool(
    "record_stock_buy",
    {
      title: "在 Option Manager 记录一笔股票买入",
      description:
        "在 Option Manager 记录一笔股票买入（扣本账户现金）。" +
        COMMON_NOTE +
        STOCK_BUY_OR_TRANSFER_NOTE +
        STOCK_ASSIGNMENT_NOTE +
        STOCK_CHECK_POSITIONS_NOTE +
        stockAmountNote("实付总额（含手续费）") +
        stockConfirmNote("账户、买入、标的、股数、总额、美东时间") +
        ACCOUNT_NOTE +
        TIME_NOTE +
        "成功时返回后端的股票记录（id、accountName、cashChange、pricePerShare 等）。" +
        stockDupNote("、同一分钟") +
        ERROR_NOTE,
      inputSchema: strict({
        accountId,
        symbol: stockSymbol,
        shares: stockShares.describe("股数（整数）"),
        amount: stockAmount("实付总额（含手续费）"),
        tradedAtLocal,
        note,
        allowDuplicate,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordStockBuy(c, args)),
  );

  server.registerTool(
    "record_stock_sell",
    {
      title: "在 Option Manager 记录一笔股票卖出",
      description:
        "在 Option Manager 记录一笔股票卖出（不能卖空；被 call 覆盖的股票不能卖，可卖股数见 list_stock_positions 的 availableShares）。" +
        "两种模式：(1) 指定批次：传 selectedLots（[{tradeId, shares}]，每批可只卖一部分），先用 list_stock_positions 查 lots[].tradeId，" +
        "shares 可省略（= 各批股数之和）；(2) 不传 selectedLots = 按 FIFO 从最早的批次卖，此时 shares 必填。" +
        COMMON_NOTE +
        STOCK_ASSIGNMENT_NOTE +
        STOCK_CHECK_POSITIONS_NOTE +
        stockAmountNote("实收总额（已扣手续费）") +
        '卖出的例子：卖 100 股、每股 9.01、手续费 0.65 → "900.35"。' +
        stockConfirmNote("账户、卖出、标的、股数、批次或 FIFO、总额、美东时间") +
        ACCOUNT_NOTE +
        TIME_NOTE +
        "成功时返回后端的股票记录（id、accountName、cashChange、pricePerShare、lotMode、soldLots、soldCost、realizedPnl 等）。" +
        stockDupNote("、同一分钟（不比较所选批次）") +
        ERROR_NOTE,
      inputSchema: strict({
        accountId,
        symbol: stockSymbol,
        selectedLots: selectedLots("可选：指定卖出哪些批次、每批多少股。不传 = FIFO"),
        shares: stockShares.optional().describe("卖出股数（整数）。不传 selectedLots 时必填"),
        amount: stockAmount("实收总额（已扣手续费）"),
        tradedAtLocal,
        note,
        allowDuplicate,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordStockSell(c, args)),
  );

  server.registerTool(
    "record_stock_transfer_in",
    {
      title: "在 Option Manager 记录股票转入（期初持仓）",
      description:
        "在 Option Manager 记录股票转入（期初持仓，不动现金）。" +
        COMMON_NOTE +
        STOCK_BUY_OR_TRANSFER_NOTE +
        STOCK_ASSIGNMENT_NOTE +
        STOCK_CHECK_POSITIONS_NOTE +
        stockAmountNote("总成本（含手续费）") +
        stockConfirmNote("账户、转入、标的、股数、总成本、日期") +
        ACCOUNT_NOTE +
        "tradeDate 是美东（America/New_York）日期，格式 YYYY-MM-DD，没有默认值；转入只填日期、不填时间，记在当天美东 00:00。" +
        "成功时返回后端的股票记录（id、accountName、cashChange \"0.00\"、pricePerShare 等）。" +
        stockDupNote("（不看日期）") +
        ERROR_NOTE,
      inputSchema: strict({
        accountId,
        symbol: stockSymbol,
        shares: stockShares.describe("股数（整数）"),
        amount: stockAmount("总成本（含手续费）"),
        tradeDate: z
          .string({ error: "tradeDate 请用字符串 YYYY-MM-DD（美东日期）" })
          .describe("转入日期，美东日期 YYYY-MM-DD"),
        note,
        allowDuplicate,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordStockTransferIn(c, args)),
  );

  server.registerTool(
    "refresh_quotes",
    {
      title: "立即刷新 Option Manager 的报价",
      description:
        "等同 Option Manager 网页的「立即刷新」：重新拉取全部账户持有的标的和期权的报价（没有参数，不能只刷新某个账户或标的）。" +
        "只更新报价，不改交易、现金、已实现盈亏；会用自动报价替换手动设置的价格。" +
        "可能要几十秒，请等它返回。1 分钟内只能刷新一次（与网页按钮共用）：冷却中不算错误（performed false、reason COOLDOWN），" +
        "直接用 get_unrealized_pnl 读盈亏即可，不要循环重试。" +
        "返回 message（中文说明，逐个列出没有完全更新的标的，请转述给用户）和后端的 performed、reason、results、status，" +
        "不含价格和盈亏；之后用 get_unrealized_pnl 看结果。" +
        NO_ORDER_NOTE,
      inputSchema: strict({}),
      // 会替换手动价，所以不是只读；不改交易数据、与网页按钮相同，所以不算破坏性；行情源在外部
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (_args, extra) => withClient((c) => withProgress(extra, "正在刷新报价", () => refreshQuotes(c))),
  );

  server.registerTool(
    "get_unrealized_pnl",
    {
      title: "查看某账户的价格、市值和未实现盈亏",
      description:
        "只读：返回某账户当前持仓的市值和未实现盈亏合计（summary：option 期权、stock 股票、total 总计）、" +
        "每个持仓的价格、市值、未实现盈亏（options[]、stocks[]），以及行情状态（marketData）。不触发刷新；想要最新价先调 refresh_quotes。" +
        ACCOUNT_NOTE +
        "报价有延迟，非交易时段是最近一次的价格；向用户报数字时带上报价时间（quoteTimeLocal，美东），" +
        "有手动价（manual 为 true，录入时间是 manualEnteredAtLocal）或「行情未更新」标记（staleLabel）时要说明。" +
        "期权空头市值为负；未实现盈亏不含将来的平仓手续费。" +
        "null 表示无法计算（unrealizedStatus：NO_QUOTE 无报价，EXPIRED_PENDING 已到期待处理），不是 0；" +
        "合计不含这些持仓，要把 excludedLabel 告诉用户。" +
        "数字都由后端算好，不要自己重新计算。" +
        "看当月 / 本季 / 今年的已实现盈亏用 get_period_pnl。" +
        CHECK_ALERTS_NOTE +
        NO_ORDER_NOTE,
      inputSchema: strict({ accountId }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => getUnrealizedPnl(c, args)),
  );

  server.registerTool(
    "get_period_pnl",
    {
      title: "按账户查看当月 / 本季 / 今年的盈亏",
      // FEAT-057 规则 8 的 a–h
      description:
        "只读：按账户返回当月（month）、当前自然季度（quarter）、今年（year）至今的已实现盈亏，分期权（option）和股票（stock），" +
        "另附一份当前未实现盈亏快照（unrealized）。日期以后端的美东今天（asOfDate）为准，没有日期参数。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项。" +
        "【只是已实现】周期数字只含已平仓、作废、被指派、行权的期权和已卖出的股票，不含仍持有的持仓；手续费已计入。" +
        "已实现盈亏不含股息、利息，它们单独列出（dividends、interest），不要加进已实现。" +
        "不含账户费用，费用用 get_pnl_by_symbol 看。" +
        "【快照不是周期变化】unrealized 是现在的快照，不是本月 / 本季 / 今年的变化；不要把它加进某个周期，也不要用它推算周期变化。" +
        "【归属日期】平仓和卖出按成交日，作废按到期日，被指派 / 行权按其日期，都是美东；开仓收付的权利金在平仓前不计入。" +
        "【被指派 / 行权的权利金】这样的期权记 1 笔，盈亏 = 被覆盖开仓批次的开仓净额（含手续费），计入 option，归属被指派 / 行权日。" +
        "权利金不计入股票成本或卖出实收：股票成本按行权价 × 股数 + 费用，卖出实收按行权价 × 股数 − 费用。" +
        "【笔数】closedCount 是记录数：一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用来算胜率。" +
        "【不能相加】三个周期互相包含（今年含本季，本季含当月），不能相加；结果按账户分开，没有跨账户合计。" +
        "【未计入的持仓】unrealized 的 excludedLabel 不为空时要告诉用户：其中已到期待处理的持仓还没有计入已实现盈亏，" +
        "处理后会算到到期日或指派 / 行权日所在的周期。" +
        "【报价】快照用的是库里最近一次报价，本工具不触发刷新；想要最新价先调 refresh_quotes，" +
        "想看报价时间和各持仓明细用 get_unrealized_pnl。" +
        CHECK_ALERTS_NOTE +
        NO_ORDER_NOTE,
      inputSchema: strict({ accountId: optionalAccountId }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => getPeriodPnl(c, args)),
  );

  server.registerTool(
    "preview_stock_split",
    {
      title: "试算一次拆股 / 合股（不写入）",
      description:
        "只读：试算一次拆股 / 合股，不写入。返回调整前 / 后股数 sharesBefore / sharesAfter、零股 fraction（fractionalShares、cost）、" +
        "每批调整前后 lots[]、受影响期权 options[]（旧合约、方向、张数、结转开仓净额、newSymbolDefault 预填新代码、" +
        "newSymbolProblem 新代码的问题、每张交割股数）。" +
        "adjustedOptions 可选：每个受影响期权一项 {expirationDate, strike, optionType, newSymbol}；不传则按预填代码试算，" +
        "newSymbol 不能为空串，想用预填值就整项不传。" +
        COMMON_NOTE +
        SPLIT_RATIO_NOTE +
        SPLIT_DATE_ACCOUNT_NOTE +
        SPLIT_PREVIEW_FIRST_NOTE +
        SPLIT_OPTIONS_NOTE +
        SPLIT_NO_SUBSTITUTE_NOTE +
        SPLIT_IRREVERSIBLE_NOTE +
        ACCOUNT_NOTE +
        SPLIT_ERROR_NOTE,
      inputSchema: strict({
        ...splitShape,
        adjustedOptions: splitShape.adjustedOptions.describe("可选：受影响期权的新代码，每个一项"),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => previewStockSplit(c, args)),
  );

  server.registerTool(
    "record_stock_split",
    {
      title: "在 Option Manager 记录一次拆股 / 合股",
      description:
        "在 Option Manager 记录一次拆股 / 合股（记在生效日美东 09:30）。" +
        COMMON_NOTE +
        SPLIT_RATIO_NOTE +
        SPLIT_PREVIEW_FIRST_NOTE +
        SPLIT_OPTIONS_NOTE +
        "有受影响期权时必须带 adjustedOptions（每个一项 {expirationDate, strike, optionType, newSymbol}），否则后端拒绝。" +
        SPLIT_FRACTION_LATER_NOTE +
        SPLIT_NO_SUBSTITUTE_NOTE +
        SPLIT_DATE_ACCOUNT_NOTE +
        SPLIT_IRREVERSIBLE_NOTE +
        "成功时返回后端的 SPLIT 记录：split.fraction 是待入账零股，split.options[] 有移除记录 removeTradeId 和结转记录 lots[].adjustedTradeId。" +
        "【防重复】同账户、同标的、同比例已有拆股 / 合股记录时（不看生效日）不写入，返回 DUPLICATE_SUSPECTED 和已有记录 id、生效日；" +
        "用户确认是另一次相同比例的拆股 / 合股，才加 allowDuplicate: true。" +
        "超时或 5xx 时可能已经记入，不要直接重试；先用 list_stock_positions（有期权时也用 list_option_positions）核对。" +
        ACCOUNT_NOTE +
        SPLIT_ERROR_NOTE,
      inputSchema: strict({
        ...splitShape,
        adjustedOptions: splitShape.adjustedOptions.describe("受影响期权的新代码，每个一项；有受影响期权时必填"),
        note,
        allowDuplicate: allowDuplicate.describe(
          "默认 false。只有用户确认是另一次相同比例的拆股 / 合股时才传 true，跳过防重复检查",
        ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordStockSplit(c, args)),
  );

  server.registerTool(
    "record_fractional_cash",
    {
      title: "在 Option Manager 记录零股现金入账",
      description:
        "在 Option Manager 记录拆股 / 合股零股的现金入账：零股按到账金额计已实现盈亏，并增加现金。" +
        COMMON_NOTE +
        "【金额和日期】amount 是券商实际到账的总额（不是每股价格，用字符串，如 \"46.00\"），cashDate 是实际到账的美东日期 YYYY-MM-DD；" +
        "都必须是用户说的券商实际入账数，不得估算，缺了先问。\"0.00\" 只有用户明确说了才传。" +
        "【先查再复述】先调 list_stock_positions，在 pendingFractions[] 找到待入账零股，fractionId 填它的 splitTradeId；" +
        "复述账户、标的、零股股数、金额、到账日期，用户确认后再调用。同一标的有多条待入账零股时按生效日列给用户，由用户指定。" +
        "【不要用别的工具代替】不要用入金、股息或 record_stock_sell 记零股现金，否则重复计算。" +
        SPLIT_IRREVERSIBLE_NOTE +
        "本工具不查重：已入账的零股后端会拒绝（该零股已经入账）。" +
        "成功时返回零股现金记录：amount 实收、soldCost 零股成本、realizedPnl 已实现盈亏、cashChange 现金变化。" +
        "超时或 5xx 时可能已经记入，不要直接重试；先用 list_stock_positions 核对该零股是否还在待入账。" +
        ACCOUNT_NOTE +
        SPLIT_ERROR_NOTE,
      inputSchema: strict({
        accountId,
        fractionId: z
          .number({ error: "fractionId 请用整数" })
          .int({ error: "fractionId 请用整数" })
          .describe("待入账零股的标识 = list_stock_positions 中 pendingFractions[].splitTradeId"),
        amount: stockAmount("券商实际到账的总额"),
        cashDate: z
          .string({ error: "cashDate 请用字符串 YYYY-MM-DD（美东日期）" })
          .describe("实际到账的美东日期 YYYY-MM-DD"),
        note,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordFractionalCash(c, args)),
  );

  server.registerTool(
    "set_adjusted_option_cash",
    {
      title: "设置调整后合约的每张交割现金",
      description:
        "设置或修改拆股 / 合股调整后合约（list_option_positions 中 adjusted 为 true）的每张交割现金；只影响估值，不影响已实现、覆盖和现金。" +
        COMMON_NOTE +
        "【金额来源】cashPerContract 是每张合约交割的现金（用字符串，如 \"22.50\"），必须来自用户或券商 / OCC 公告，" +
        "不得按零股比例或股价估算；缺了先问。" +
        "【复述】复述账户、合约（新代码 symbol 如 ZEXA1 + 到期日 + 行权价 + 类型）和金额，用户确认后再调用。" +
        "不能清空（回到未定），需要时请用户到网页操作。同一值再设一次无害，所以不查重；设错了可以再调一次设成正确值。" +
        "成功时返回调整后合约（deliverableSymbol、deliverableSharesPerContract、deliverableCashPerContract、deliverableCashPending、adjustmentLabel）。" +
        "超时或 5xx 时可能已经保存，不要直接重试；先用 list_option_positions 核对。" +
        ACCOUNT_NOTE +
        SPLIT_ERROR_NOTE,
      inputSchema: strict({
        ...contractShape,
        symbol: z.string({ error: "symbol 请用字符串" }).describe("调整后合约的新代码，如 ZEXA1"),
        cashPerContract: z
          .string(STRING_AMOUNT("金额"))
          .describe("每张合约交割的现金，字符串，如 \"22.50\"；来自用户或券商 / OCC 公告"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => setAdjustedOptionCash(c, args)),
  );

  server.registerTool(
    "record_cash_income",
    {
      title: "在 Option Manager 记录到账的股息或利息",
      // FEAT-070 规则 8–10；短于 2048 个字符
      description:
        "在 Option Manager 记录一笔已到账的股息（DIVIDEND）或利息（INTEREST）：增加现金并计入盈亏，不算入金。" +
        COMMON_NOTE +
        "【复述】调用前复述账户、类型、标的、金额、到账时间，用户确认后再调用；一次记一笔，逐笔确认、逐笔调用。" +
        "【标的】只有股息可以填 symbol。用户没说是哪个标的时先问一次，不想填可以省略。" +
        "拆股 / 合股后仍填股票代码（如 ZEXA），不填调整后期权的代码（如 ZEXA1）。" +
        "【金额】amount 是实际到账的金额，正数，用字符串（如 \"120.35\"）；必须是用户说的或券商记录里的，不得按每股股息估算。" +
        "【时间】receivedAtLocal 是到账时间，美东 YYYY-MM-DDTHH:mm，不带时区、没有默认值；填到账日，不是除息日。" +
        "用户只给日期时填当天 09:30（今天还没到 09:30 就填当前时间），并在复述里说明。" +
        "【不能用本工具】预扣税、付给券商的利息、入金、出金、费用，请用户到网页资金页记录；零股现金用 record_fractional_cash。" +
        "【防重复】同账户、同类型、同金额、同一美东日期已有记录时不写入，返回 DUPLICATE_SUSPECTED 和已有资金记录 id" +
        "（两边都填了标的且不同的不算）；同一天、同金额的入金也算，可能已按入金记录，请用户到网页资金页把类型改成股息或利息。" +
        "用户确认是另一笔，才加 allowDuplicate: true。" +
        "【超时或 5xx】可能已经记入：用同样的参数再调一次，不加 allowDuplicate，由防重复检查判断。" +
        "【记错的后果】本 MCP 不能修改或删除，只能请用户到网页资金页处理。" +
        "成功时返回后端的资金记录（id、type、symbol、amount、occurredAtLocal）。" +
        "可以用 get_cash_ledger 核对是否已经记入。" +
        ACCOUNT_NOTE +
        SPLIT_ERROR_NOTE,
      inputSchema: strict({
        accountId,
        type: z
          .enum(["DIVIDEND", "INTEREST"], { error: "type 只能是 DIVIDEND（股息）或 INTEREST（利息）" })
          .describe("DIVIDEND 股息 / INTEREST 利息"),
        amount: z.string(STRING_AMOUNT("金额")).describe("实际到账的金额，字符串，只填正数，如 \"120.35\""),
        receivedAtLocal: z
          .string({ error: "receivedAtLocal 请用字符串 YYYY-MM-DDTHH:mm（美东时间）" })
          .describe("到账时间，美东本地时间 YYYY-MM-DDTHH:mm（不带时区）；不是除息日"),
        symbol: z
          .string({ error: "symbol 请用字符串" })
          .optional()
          .describe("可选，只用于股息：派发股息的股票代码，如 ZEXA（大小写不敏感）"),
        note,
        allowDuplicate: allowDuplicate.describe(
          "默认 false。只有用户确认是同一天、同金额的另一笔时才传 true，跳过防重复检查",
        ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => withClient((c) => recordCashIncome(c, args)),
  );

  // FEAT-071：说明全文与 docs/api/FEAT-071.md 相同；各短于 2048 个字符
  server.registerTool(
    "get_expiration_alerts",
    {
      title: "按账户查看期权的到期和指派提醒",
      description:
        "只读：按账户列出期权的到期和指派提醒，内容与网页首页相同。" +
        "attention 是需关注的（已过期未处理、今天到期、价内或接近行权价的空头、报价不可用等，原因在 reasons），upcoming 是 7 天内到期的其它持仓。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户个数。" +
        "【什么时候查】用户问持仓或盈亏时，如果本次对话还没查过，顺便查一次，有需关注的就告诉用户；每次对话最多顺便查一次。用户直接问到期、指派时随时可查。" +
        "【报价】用的是库里最近一次的报价，本工具不触发刷新；想要最新价先调 refresh_quotes。报数字时带上报价时间；标有「报价已过期」时要告诉用户。" +
        "【只是提醒】价内不等于已被指派。不能据此记录被指派、行权或作废，实际结果必须由用户或券商确认。" +
        "【未判断的】unjudgedLabel 不为空时要告诉用户：这些较远到期的空头没有判断价内 / 价外。" +
        "【没有除息日数据】call 可能因除息提前被指派，这里不会提示。只陈述事实，不给操作建议。" +
        "【null】表示不适用或算不出，不是 0。" +
        "【分工】批次、可平张数、可记录的张数和日期用 list_option_positions；市值和未实现盈亏用 get_unrealized_pnl。" +
        NO_ORDER_NOTE,
      inputSchema: strict({ accountId: optionalAccountId }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => getExpirationAlerts(c, args)),
  );

  server.registerTool(
    "list_roll_chains",
    {
      title: "按账户查看期权展期链",
      description:
        "只读：按账户列出期权展期链（平掉旧合约、换到新合约的一串交易），与网页策略页的「展期链」相同。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。" +
        "默认只列进行中的；status 用 ENDED 看已结束的，ALL 看全部。" +
        "inProgressCount、endedCount 不受 status 影响，用户问某个标的时，已结束的也有就告诉他。" +
        "symbol 填股票代码，拆股 / 合股后仍填股票代码（如 ZEXA，不填 ZEXA1）。includeRows: true 带每笔明细。" +
        "【金额】cumulativeNet 累计净收含还没平仓的权利金，不等于已赚到的钱；realizedPnl 是已实现；currentPnl 是进行中的当前盈亏，finalPnl 是已结束的最终盈亏。" +
        "null 表示不适用或算不出（原因在 currentPnlLabel），不是 0。rollNetAmount 是整次展期的净额，同一次的几行带相同的值，不要相加。" +
        "链不含股票盈亏，也不含账户费用和股息。" +
        "【可能的展期】suggestions 不为空时，相关的链可能还不完整：要告诉用户，并请用户到网页策略页的「展期链」确认；本工具不能确认或忽略。" +
        "suggestions 总是该账户的全部提示，不按 status、symbol 过滤。" +
        "【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部。" +
        "【分工】没有展期过的仓位不在这里，用 list_option_positions。当前盈亏用库里最近一次报价，想要最新价先调 refresh_quotes。" +
        NO_ORDER_NOTE,
      inputSchema: strict({
        accountId: optionalAccountId,
        status: z
          .enum(ROLL_STATUSES, { error: "status 只能是 IN_PROGRESS、ENDED、ALL" })
          .optional()
          .describe("默认 IN_PROGRESS 进行中；ENDED 已结束；ALL 全部"),
        symbol: z
          .string({ error: "symbol 请用字符串" })
          .optional()
          .describe("可选，只看该标的的链，填股票代码，如 ZEXA（大小写不敏感）"),
        includeRows: z
          .boolean({ error: "includeRows 请用 true 或 false" })
          .optional()
          .describe("默认 false；true 时每条链带每笔明细 rows"),
        ...pageFields,
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => listRollChains(c, args)),
  );

  server.registerTool(
    "get_account_performance",
    {
      title: "按账户查看历史表现",
      description:
        "只读：按账户查看历史表现（每日收盘的账户总值、净投入、累计盈亏，以及一段时间的盈亏和来源），与网页的盈亏分析相同。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项。" +
        "range 默认 ALL；CUSTOM 时用 startDate / endDate（美东 YYYY-MM-DD，可只填一端），其它范围不能带日期。" +
        "默认只返回汇总；includeDaily: true 另按天列出，最近的在前，page、size 只用于每日数据，汇总不受分页影响。" +
        "【按收盘价】latest 是范围内最后一个有总值的日子，不是现在；报数字时带上日期。现在的未实现盈亏用 get_unrealized_pnl，两者不要相减。" +
        "【净投入】netInvested 是入金减出金，再加转入股票的成本，不是盈亏；入金、出金不影响 rangePnl。" +
        "【区间盈亏】rangePnl 是从 rangePnlFromDate 收盘到 rangePnlToDate 收盘的变化，至少要有两个有总值的日子。" +
        "breakdown 是它的来源：股票、期权的已实现和未实现的变化，以及股息、利息、费用、待入账零股。" +
        "total.pnl 已包含股息、利息、费用、待入账零股和未归类差额，不要再加一次。" +
        "【估算和缺口】estimatedCount 或 gapCount 大于 0 时要告诉用户；includeDaily 可以看到是哪些天和原因。null 表示没有或算不出，不是 0。" +
        "【不能相加】各账户的 rangePnl 不要相加当作网页「全部账户」的数字：账户开始的日期不同，结果可能不一样。" +
        "【没有列完】remaining 大于 0 时告诉用户还有多少天没列出。" +
        "【分工】当月 / 本季 / 今年的已实现盈亏用 get_period_pnl。不含收益率、回撤或与指数的对比，不要自己推算。" +
        NO_ORDER_NOTE,
      inputSchema: strict({
        accountId: optionalAccountId,
        ...rangeFields,
        includeDaily: z
          .boolean({ error: "includeDaily 请用 true 或 false" })
          .optional()
          .describe("默认 false，只返回汇总；true 时另带每日数据 days"),
        page: pageFields.page.describe("第几页，默认 1；只用于每日数据"),
        size: pageFields.size.describe("每页天数，默认 20，最多 100；只用于每日数据"),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => getAccountPerformance(c, args)),
  );

  // FEAT-072：说明全文与 docs/api/FEAT-072.md 相同；各短于 2048 个字符
  server.registerTool(
    "list_trades",
    {
      title: "按账户查看交易记录",
      description:
        "只读：按账户列出以前记录的交易，最近的在前。" +
        "kind 必填：OPTION 期权（开仓、平仓、作废、被指派、行权、拆股调整）或 STOCK 股票（买入、卖出、转入、被指派 / 行权生成的记录、拆股、零股现金），两种分开查。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项。" +
        "可按 symbol、actions（可多个）、startDate / endDate（可只填一端）筛选；expirationDate、strike、optionType 只用于 OPTION。" +
        "查 ZEXA 会带出拆股调整后的 ZEXA1 合约。" +
        "【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部，也不要自己把列表加起来当合计。" +
        "【日期】都是美东；作废按到期日，被指派 / 行权按其日期。" +
        "【金额】netAmount、amount 是正数的总额，cashChange 是带正负的现金变动。" +
        "被指派 / 行权的现金记在期权记录上，生成的股票记录 cashChange 为 0.00，不要重复计算。SPLIT_OPEN 的 netAmount 是原开仓结转来的同一笔权利金，不是新收付，不要重复计算。" +
        "开仓收付的权利金不是盈亏；盈亏看 realizedPnl，不含股息、利息、费用，开仓为 null，不是 0。hasAuditLog 为 true 表示修改过。" +
        "【分工】现在持有什么、批次用 list_option_positions、list_stock_positions；每一笔平仓的结果用 list_closed_trades；任意时间范围和每个标的的盈亏、股息、费用用 get_pnl_by_symbol；当月 / 本季 / 今年的已实现用 get_period_pnl；展期的来龙去脉用 list_roll_chains；入金、出金、股息用 get_cash_ledger。" +
        "【记错了】本 MCP 不能修改或删除，请用户到网页处理。" +
        NO_ORDER_NOTE,
      inputSchema: strict({
        kind: z
          .enum(["OPTION", "STOCK"], { error: "kind 必须是 OPTION（期权）或 STOCK（股票）" })
          .describe("OPTION 期权 / STOCK 股票"),
        accountId: optionalAccountId,
        ...recordFilters,
        actions: z
          .array(z.string({ error: "actions 请用字符串数组" }).regex(/\S/, { error: "actions 至少填一个类型，不要填空白" }), {
            error: "actions 请用字符串数组",
          })
          .min(1, { error: "actions 至少填一个类型，不要填空白" })
          .optional()
          .describe(
            "可选，可多个。OPTION：STO、BTO 开仓，BTC、STC 平仓，EXP 作废，ASG 被指派，EXR 行权，SPLIT_REMOVE、SPLIT_OPEN 拆股调整；" +
              "STOCK：BUY、SELL、TRANSFER_IN 转入，ASSIGN_BUY、ASSIGN_SELL 被指派，EXERCISE_BUY、EXERCISE_SELL 行权，SPLIT 拆股，FRACTION_CASH 零股现金",
          ),
        expirationDate: contractFields.expirationDate.optional().describe("可选，只用于 OPTION：到期日 YYYY-MM-DD"),
        strike: contractFields.strike.optional().describe("可选，只用于 OPTION：行权价，字符串，如 \"50\""),
        optionType: z
          .enum(["CALL", "PUT"], { error: "optionType 只能是 CALL 或 PUT" })
          .optional()
          .describe("可选，只用于 OPTION：CALL 或 PUT"),
        ...pageFields,
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => listTrades(c, args)),
  );

  server.registerTool(
    "list_closed_trades",
    {
      title: "按账户查看每一笔平仓",
      description:
        "只读：按账户列出每一笔平仓的结果，最近的在前：期权的平仓（BTC / STC）、作废（EXP）、被指派（ASG）、行权（EXR），以及股票的卖出（SELL、ASSIGN_SELL、EXERCISE_SELL、FRACTION_CASH 零股现金）。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。" +
        "可按 type、symbol、startDate / endDate（平仓日期，可只填一端）筛选；查 ZEXA 会带出拆股调整后的 ZEXA1 合约。" +
        "【合计】closedCount、realizedPnlTotal 是全部符合条件的，不只是这一页；直接用它们，不要自己把列表加起来。" +
        "【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部。" +
        "【日期】都是美东；平仓和卖出按成交日，作废按到期日，被指派 / 行权按其日期。" +
        "【盈亏】realizedPnl 已计入手续费，不含股息、利息、账户费用，也不含仍持有的持仓。openingNetTotal、closeNetAmount 按现金方向带正负。" +
        "【笔数】一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用笔数算胜率。null 表示不适用，不是 0。" +
        "【分工】包括开仓在内的所有记录用 list_trades；每个标的赚了多少、股息、费用用 get_pnl_by_symbol；当月 / 本季 / 今年的已实现合计用 get_period_pnl；某次展期的来龙去脉用 list_roll_chains。" +
        "【记错了】本 MCP 不能修改或删除，请用户到网页处理。" +
        NO_ORDER_NOTE,
      inputSchema: strict({
        accountId: optionalAccountId,
        type: z
          .enum(["OPTION", "STOCK"], { error: "type 只能是 OPTION 或 STOCK" })
          .optional()
          .describe("可选，OPTION 期权 / STOCK 股票；不传 = 都要"),
        ...recordFilters,
        ...pageFields,
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => listClosedTrades(c, args)),
  );

  server.registerTool(
    "get_cash_ledger",
    {
      title: "按账户查看现金和资金流水",
      description:
        "只读：按账户查看现在的现金（totalCash 总现金、frozenCash 冻结、availableCash 可用）和资金流水，最近的在前。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。" +
        "【类型】types 可多个：DEPOSIT 入金、WITHDRAWAL 出金、FEE 费用、DIVIDEND 股息、INTEREST 利息、TRADE 买卖期权和股票的收付（含被指派、行权、零股现金）。" +
        "默认不含 TRADE；tradeRowCount 是同一日期范围内没有列出的交易收付条数，加上 TRADE 可以列出。" +
        "可用 startDate / endDate（美东，可只填一端）筛选；三个现金数总是现在的，不随日期变化。" +
        "【怎么读】amount 带正负。balanceAfter 是这一笔之后该账户自己的现金，不含持仓市值，也计入了没有列出的交易收付。symbol 只有股息才有，null 表示没有填。" +
        "【不是盈亏】入金、出金不是盈亏；交易收付（如开仓权利金）也不是，已实现盈亏用 get_pnl_by_symbol 或 list_closed_trades 看。" +
        "以前按入金记录、还没改类型的股息在这里是入金。" +
        "【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部，也不要自己把列表加起来当合计；股息、利息、费用的合计用 get_pnl_by_symbol。" +
        "【分工】每笔交易的明细用 list_trades；持仓市值用 get_unrealized_pnl。" +
        "【记错了】本 MCP 不能修改或删除，请用户到网页资金页处理。" +
        NO_ORDER_NOTE,
      inputSchema: strict({
        accountId: optionalAccountId,
        types: z
          .array(z.enum(LEDGER_TYPES, { error: `types 只能是 ${LEDGER_TYPES.join("、")}` }), { error: "types 请用数组" })
          .min(1, { error: "types 至少填一个类型" })
          .optional()
          .describe(
            "可选，可多个：DEPOSIT 入金、WITHDRAWAL 出金、FEE 费用、DIVIDEND 股息、INTEREST 利息、TRADE 交易收付；默认除 TRADE 外都要",
          ),
        startDate: recordFilters.startDate,
        endDate: recordFilters.endDate,
        ...pageFields,
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => getCashLedger(c, args)),
  );

  server.registerTool(
    "get_pnl_by_symbol",
    {
      title: "按账户查看每个标的的已实现盈亏和股息",
      description:
        "只读：按账户查看一段时间内每个标的的已实现盈亏和股息，另有该账户在这段时间的已实现合计（realizedPnlTotal，option 期权、stock 股票）、股息、利息、账户费用；与网页盈亏分析「已实现」的按标的表相同。" +
        "accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。" +
        "range 默认 ALL；CUSTOM 时用 startDate / endDate（美东 YYYY-MM-DD，可只填一端），其它范围不能带日期。" +
        "【分开看】已实现盈亏不含股息、利息、账户费用，不要加进已实现；accountFees 是负数。也不含仍持有的持仓，未实现盈亏用 get_unrealized_pnl。" +
        "【按标的】symbols 已按后端的次序排好。symbol 为 null 的一行是没有填标的的股息。拆股调整后合约（如 ZEXA1）的盈亏归在 ZEXA 下；股息按录入时填的代码。" +
        "以前按入金记录、还没改类型的股息不在这里。null 表示没有，合计直接用后端给出的。" +
        "【日期】都是美东；平仓和卖出按成交日，作废按到期日，被指派 / 行权按其日期，开仓收付的权利金在平仓前不计入。" +
        "【笔数】一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用笔数算胜率。" +
        "【分工】当月 / 本季 / 今年的已实现合计用 get_period_pnl；每一笔平仓用 list_closed_trades；每一笔股息、利息、费用用 get_cash_ledger。" +
        "【记错了】本 MCP 不能修改或删除，请用户到网页处理。" +
        NO_ORDER_NOTE,
      inputSchema: strict({ accountId: optionalAccountId, ...rangeFields }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => withClient((c) => getPnlBySymbol(c, args)),
  );

  return server;
}
