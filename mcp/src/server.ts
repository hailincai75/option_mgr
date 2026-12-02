/**
 * MCP server：注册 4 个工具（FEAT-053）。只在 Option Manager 里记账，不向任何券商下单。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { BackendClient, type FetchLike } from "./backend.js";
import { resolveApiUrl } from "./config.js";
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

const STRING_AMOUNT = (label: string) => ({ error: `${label}请用字符串（如 "120.35"），不要用数字` });

const accountId = z
  .number({ error: "accountId 必须是整数账户 id（先用 list_accounts 查）" })
  .int({ error: "accountId 必须是整数账户 id（先用 list_accounts 查）" })
  .describe("账户 id（整数），先用 list_accounts 查");

const contractShape = {
  accountId,
  symbol: z.string({ error: "symbol 请用字符串" }).describe("标的，如 IXQZ（大小写不敏感）"),
  expirationDate: z.string({ error: "expirationDate 请用字符串 YYYY-MM-DD" }).describe("到期日 YYYY-MM-DD"),
  strike: z.string(STRING_AMOUNT("行权价")).describe("行权价，字符串，如 \"50\"、\"12.5\""),
  optionType: z.enum(["CALL", "PUT"]).describe("CALL 或 PUT"),
};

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
        "remainingFrozen、closeDefault）。平仓指定批次前先用它查 tradeId。不含行情、Greeks、未实现盈亏。" +
        ACCOUNT_NOTE +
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

  return server;
}
