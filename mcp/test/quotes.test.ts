import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../src/backend.js";
import { easternSeconds, refreshMessage } from "../src/quotes.js";
import { backendError, call, connect, fakeFetch, json, parsed, text, type RecordedRequest } from "./helpers.js";

// 场景 S（FEAT-056）：账户 2 小账户；QRTV、IXQZ 为虚构标的
const LOCAL = "http://localhost:8080";
const REFRESH = "/api/market-data/refresh";

const STATUS = {
  stale: false,
  warning: null,
  lastSuccessAt: "2026-11-23T15:02:00Z",
  lastSuccessAtLocal: "2026-11-23T10:02:00",
  lastAttemptAt: "2026-11-23T15:02:00Z",
  lastAttemptAtLocal: "2026-11-23T10:02:00",
  lastRefreshAt: "2026-11-23T15:02:00Z",
  lastRefreshAtLocal: "2026-11-23T10:02:00",
  refreshAvailableAt: "2026-11-23T15:03:00Z",
  refreshAllowed: false,
  trackedSymbolCount: 2,
  optionSource: "YAHOO",
  riskFreeRatePercent: "4.00",
};

function outcome(symbol: string, result = "SUCCESS", underlyingPriceSource: string | null = "YAHOO") {
  return {
    symbol,
    result,
    optionSource: "YAHOO",
    yahooResult: result === "SUCCESS" ? "SUCCESS" : "NETWORK_ERROR",
    cboeResult: null,
    finnhubResult: underlyingPriceSource === "YAHOO" ? null : underlyingPriceSource ? "SUCCESS" : "NETWORK_ERROR",
    underlyingPriceSource,
    failureDetail: null,
  };
}

function refreshed(results: unknown[], status: Record<string, unknown> = STATUS) {
  return { performed: true, reason: null, results, status };
}

const COOLDOWN = { performed: false, reason: "COOLDOWN", results: [], status: STATUS };
const ALL_OK = refreshed([outcome("IXQZ"), outcome("QRTV")]);

const group = (marketValue: string, unrealizedPnl: string, includedCount: number, noQuoteCount = 0) => ({
  marketValue,
  unrealizedPnl,
  includedCount,
  noQuoteCount,
  expiredPendingCount: 0,
});

const SUMMARY = {
  asOfDate: "2026-11-23",
  option: group("210.00", "111.75", 3, 1),
  stock: group("6200.00", "320.00", 1),
  total: group("6410.00", "431.75", 4, 1),
  excludedLabel: "1 个持仓无报价，未计入",
};

const underlying = (symbol: string, price: string) => ({
  price,
  source: "YAHOO",
  quoteTimeLocal: "2026-11-23T10:02:00",
  manual: false,
  manualEnteredAtLocal: null,
  fetchFailed: false,
  staleLabel: null,
  // 后端还有、MCP 不返回的字段
  ...{ symbol, automaticPrice: price, quoteTime: "2026-11-23T15:02:00Z", manualEnteredAt: null },
});

const P1_ROW = {
  contractLabel: "QRTV 2026-12-18 50 P",
  symbol: "QRTV",
  expirationDate: "2026-12-18",
  strike: "50",
  optionType: "PUT",
  direction: "SHORT",
  contracts: 1,
  multiplier: 100,
  openingNetTotal: "118.70",
  expirationStatus: "ACTIVE",
  marketValue: "-95.00",
  unrealizedPnl: "23.70",
  unrealizedPnlPercent: "19.97",
  unrealizedStatus: "OK",
  unrealizedLabel: null,
};
const P1_QUOTE = {
  bid: "0.90",
  ask: "1.00",
  mark: "0.95",
  markBasis: "MID",
  source: "YAHOO",
  quoteTimeLocal: "2026-11-23T10:02:00",
  manual: false,
  manualEnteredAtLocal: null,
  contractStatusLabel: null,
  fetchFailed: false,
  staleLabel: null,
};
const P4_ROW = {
  ...P1_ROW,
  contractLabel: "QRTV 2026-12-18 47.5 P",
  strike: "47.5",
  openingNetTotal: "45.00",
  marketValue: null,
  unrealizedPnl: null,
  unrealizedPnlPercent: null,
  unrealizedStatus: "NO_QUOTE",
  unrealizedLabel: "无报价",
};
const P4_QUOTE = { ...P1_QUOTE, bid: null, ask: null, mark: null, markBasis: null, source: null, quoteTimeLocal: null };
const STOCK_ROW = {
  symbol: "IXQZ",
  shares: 100,
  totalCost: "5880.00",
  averageCost: "58.8000",
  marketValue: "6200.00",
  unrealizedPnl: "320.00",
  unrealizedPnlPercent: "5.44",
  unrealizedStatus: "OK",
  unrealizedLabel: null,
};

/** 后端完整行：带 MCP 不返回的批次、Greeks 等 */
const optionRow = (row: object, quote: object) => ({
  ...row,
  closable: true,
  lots: [{ tradeId: 1, unrealizedPnl: "23.70" }],
  greeks: { delta: "-0.30" },
  optionQuote: { ...quote, automaticMark: "0.95", contractStatus: "QUOTED", lastSuccessAt: null },
  underlyingQuote: underlying("QRTV", "53.10"),
});

type Responses = Record<string, unknown>;
const BODIES: Responses = {
  "/api/positions/unrealized-summary": SUMMARY,
  "/api/option-positions": { asOfDate: "2026-11-23", positions: [optionRow(P1_ROW, P1_QUOTE), optionRow(P4_ROW, P4_QUOTE)] },
  "/api/stock-positions": { positions: [{ ...STOCK_ROW, lots: [], quote: underlying("IXQZ", "62.00") }] },
  "/api/market-data/status": STATUS,
};

async function pnlClient(overrides: Responses = {}) {
  const bodies = { ...BODIES, ...overrides };
  const { fetch, requests } = fakeFetch((req) => {
    const body = bodies[req.path];
    return body instanceof Response ? body : json(200, body);
  });
  return { client: await connect({ apiUrl: LOCAL, fetch }), requests };
}

async function refreshClient(body: unknown) {
  const { fetch, requests } = fakeFetch(() => (body instanceof Response ? body : json(200, body)));
  return { client: await connect({ apiUrl: LOCAL, fetch }), requests };
}

const summarizeRequests = (requests: RecordedRequest[]) =>
  requests.map((r) => [r.method, r.path, r.headers["x-account-id"] ?? null]);

afterEach(() => {
  vi.useRealTimers();
});

describe("tools/list (acceptance 9)", () => {
  async function tools() {
    const { client } = await refreshClient(ALL_OK);
    return Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t]));
  }

  it("refresh_quotes has no parameters; get_unrealized_pnl only accountId; annotations", async () => {
    const byName = await tools();
    const refresh = byName["refresh_quotes"]!;
    expect(refresh.inputSchema.properties ?? {}).toEqual({});
    expect(refresh.inputSchema.required ?? []).toEqual([]);
    expect(refresh.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true });
    const pnl = byName["get_unrealized_pnl"]!;
    expect(Object.keys(pnl.inputSchema.properties ?? {})).toEqual(["accountId"]);
    expect(pnl.inputSchema.required).toEqual(["accountId"]);
    expect(pnl.annotations).toMatchObject({ readOnlyHint: true });
  });

  it.each([
    [
      "refresh_quotes",
      [
        "全部账户",
        "只更新报价，不改交易、现金、已实现盈亏",
        "替换手动设置的价格",
        "可能要几十秒",
        "1 分钟内只能刷新一次",
        "直接用 get_unrealized_pnl 读盈亏即可，不要循环重试",
        "之后用 get_unrealized_pnl 看结果",
      ],
    ],
    [
      "get_unrealized_pnl",
      [
        "先用 list_accounts",
        "想要最新价先调 refresh_quotes",
        "报价有延迟，非交易时段是最近一次的价格",
        "带上报价时间",
        "手动价",
        "「行情未更新」标记",
        "期权空头市值为负",
        "不含将来的平仓手续费",
        "null 表示无法计算",
        "无报价",
        "已到期待处理",
        "不是 0",
        "合计不含这些持仓，要把 excludedLabel 告诉用户",
        "看当月 / 本季 / 今年的已实现盈亏用 get_period_pnl",
      ],
    ],
    ["list_option_positions", ["看价格和盈亏用 get_unrealized_pnl"]],
    ["list_stock_positions", ["看价格和盈亏用 get_unrealized_pnl"]],
  ])("%s: the description carries its rule 6 points", async (name, phrases) => {
    const description = (await tools())[name]!.description ?? "";
    for (const phrase of phrases) expect(description).toContain(phrase);
  });
});

describe("refresh_quotes", () => {
  it("acceptance 1: one POST without account or body; the backend fields unchanged plus message", async () => {
    const { client, requests } = await refreshClient(ALL_OK);
    const result = await call(client, "refresh_quotes");
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual({ message: "已刷新 2 个标的的报价", ...ALL_OK });
    expect(summarizeRequests(requests)).toEqual([["POST", REFRESH, null]]);
    expect(requests[0]!.body).toBeUndefined();
  });

  it("may be called without an arguments object", async () => {
    const { client } = await refreshClient(ALL_OK);
    expect((await client.callTool({ name: "refresh_quotes" })).isError).toBeFalsy();
  });

  it("acceptance 4: the cooldown is not an error, is not retried, and gives both times in US Eastern", async () => {
    const { client, requests } = await refreshClient(COOLDOWN);
    const result = await call(client, "refresh_quotes");
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual({
      message:
        "1 分钟内已刷新过（上次 2026-11-23 10:02:00 美东），这次没有重新拉取；2026-11-23 10:03:00 美东后可再刷新",
      ...COOLDOWN,
    });
    expect(requests).toHaveLength(1);
  });

  it.each([
    [
      "acceptance 5: FALLBACK",
      [outcome("IXQZ"), outcome("QRTV", "FALLBACK", "FINNHUB")],
      "已刷新，但 1 个标的没有完全更新：QRTV（期权报价没有更新，仍是上次的值；标的价已更新）",
    ],
    [
      "acceptance 5: all FAILED",
      [outcome("IXQZ", "FAILED", null), outcome("QRTV", "FAILED", null)],
      "已刷新，但 2 个标的没有完全更新：IXQZ（期权报价和标的价都没有更新，仍是上次的值）；" +
        "QRTV（期权报价和标的价都没有更新，仍是上次的值）",
    ],
    [
      "SUCCESS without an underlying price",
      [outcome("IXQZ"), outcome("QRTV", "SUCCESS", null)],
      "已刷新，但 1 个标的没有完全更新：QRTV（标的价没有更新，仍是上次的值）",
    ],
    ["SUCCESS with the price from Finnhub is complete", [outcome("QRTV", "SUCCESS", "FINNHUB")], "已刷新 1 个标的的报价"],
    ["nothing tracked", [], "没有需要刷新的标的"],
  ])("%s", async (_name, results, message) => {
    // status.warning 为空（非交易时段）也要按每个标的的结果判断
    const { client } = await refreshClient(refreshed(results));
    const result = await call(client, "refresh_quotes");
    expect(result.isError).toBeFalsy();
    expect((parsed(result) as { message: string }).message).toBe(message);
  });

  it("status.warning alone does not make a refresh incomplete", () => {
    expect(refreshMessage(refreshed([outcome("QRTV")], { ...STATUS, stale: true, warning: "行情未更新" }))).toBe(
      "已刷新 1 个标的的报价",
    );
  });

  const { underlyingPriceSource: _omitted, ...withoutPriceSource } = outcome("QRTV");
  it.each([
    ["not an object", []],
    ["no status", { performed: true, reason: null, results: [] }],
    ["no results", { performed: true, reason: null, status: STATUS }],
    ["no performed", { reason: null, results: [], status: STATUS }],
    ["unknown reason", { ...COOLDOWN, reason: "OTHER" }],
    ["cooldown without times", { ...COOLDOWN, status: { ...STATUS, refreshAvailableAt: null } }],
    ["unknown symbol result", refreshed([outcome("QRTV", "PARTIAL")])],
    ["missing price source", refreshed([withoutPriceSource])],
  ])("an unexpected backend response is a failure, not a made-up message: %s", async (_name, body) => {
    const { client, requests } = await refreshClient(body);
    const result = await call(client, "refresh_quotes");
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("结构不符合约定");
    expect(requests).toHaveLength(1);
  });

  it("backend errors are passed through", async () => {
    const { client } = await refreshClient(backendError(500, "INTERNAL_ERROR", "Internal server error", REFRESH));
    const result = await call(client, "refresh_quotes");
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 500, code: "INTERNAL_ERROR" });
  });

  it.each([{ symbol: "QRTV" }, { accountId: 2 }])("unknown parameters are refused without a request: %j", async (args) => {
    const { client, requests } = await refreshClient(ALL_OK);
    const result = await call(client, "refresh_quotes", args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(`本工具没有这些参数：${Object.keys(args)[0]}`);
    expect(requests).toHaveLength(0);
  });
});

describe("easternSeconds", () => {
  it.each([
    ["2026-11-23T15:03:00Z", "2026-11-23 10:03:00"],
    ["2026-07-01T04:00:30Z", "2026-07-01 00:00:30"],
    ["2026-11-23T15:03:00.000001Z", "2026-11-23 10:03:00"],
    ["2026-11-23T15:03:59.250Z", "2026-11-23 10:04:00"],
  ])("%s -> %s", (utc, eastern) => expect(easternSeconds(utc)).toBe(eastern));

  it.each([null, undefined, 5, "", "2026-11-23T10:03:00"])("%j -> null", (v) => expect(easternSeconds(v)).toBeNull());
});

describe("waiting limits (acceptance 8)", () => {
  /** 后端在 delayMs 后才返回（undefined = 一直不返回）；遵守 abort */
  function slowFetch(body: unknown, delayMs?: number) {
    const requests: string[] = [];
    const fetch: FetchLike = (input, init) =>
      new Promise<Response>((resolve, reject) => {
        requests.push(`${init?.method} ${new URL(input).pathname}`);
        if (delayMs !== undefined) setTimeout(() => resolve(json(200, body)), delayMs);
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason as Error));
      });
    return { fetch, requests };
  }

  async function start(
    fetch: FetchLike,
    name: string,
    args: Record<string, unknown> = {},
    options: Parameters<Awaited<ReturnType<typeof connect>>["callTool"]>[2] = { timeout: 600_000 },
  ) {
    const client = await connect({ apiUrl: LOCAL, fetch });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const state: { result?: Awaited<ReturnType<typeof call>>; error?: unknown } = {};
    void client.callTool({ name, arguments: args }, undefined, options).then(
      (r) => (state.result = r as Awaited<ReturnType<typeof call>>),
      (e: unknown) => (state.error = e),
    );
    return state;
  }

  it.each([20_000, 119_000])("a refresh that takes %d ms returns normally", async (delay) => {
    const { fetch, requests } = slowFetch(ALL_OK, delay);
    const state = await start(fetch, "refresh_quotes");
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(state.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.result?.isError).toBeFalsy();
    expect(parsed(state.result!)).toMatchObject({ performed: true, message: "已刷新 2 个标的的报价" });
    expect(requests).toEqual([`POST ${REFRESH}`]);
  });

  it("after 120 seconds the refresh fails with the rule 5 text; only one request was sent", async () => {
    const { fetch, requests } = slowFetch(ALL_OK);
    const state = await start(fetch, "refresh_quotes");
    await vi.advanceTimersByTimeAsync(119_999);
    expect(state.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.result?.isError).toBe(true);
    expect(text(state.result!)).toBe(
      "刷新超过 120 秒还没有完成（http://localhost:8080）。后端可能仍在刷新，请不要马上再次刷新；等 1–2 分钟后用 get_unrealized_pnl 查看报价时间",
    );
    await vi.advanceTimersByTimeAsync(300_000);
    expect(requests).toEqual([`POST ${REFRESH}`]);
  });

  it("get_unrealized_pnl still waits 15 seconds", async () => {
    const { fetch, requests } = slowFetch({});
    const state = await start(fetch, "get_unrealized_pnl", { accountId: 2 });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(state.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.result?.isError).toBe(true);
    expect(text(state.result!)).toBe(
      "Option Manager 后端没有响应（http://localhost:8080 超时），请确认后端正在运行（start.cmd）后重试",
    );
    expect(requests).toHaveLength(4);
  });

  it("progress every 10 seconds keeps a client with the default 60 second timeout waiting", async () => {
    const { fetch } = slowFetch(ALL_OK, 95_000);
    const progress: unknown[] = [];
    const state = await start(fetch, "refresh_quotes", {}, {
      onprogress: (p) => progress.push(p),
      resetTimeoutOnProgress: true,
    });
    await vi.advanceTimersByTimeAsync(95_000);
    expect(state.error).toBeUndefined();
    expect(state.result?.isError).toBeFalsy();
    expect(progress).toHaveLength(9);
    expect(progress[0]).toEqual({ progress: 10, total: 120, message: "正在刷新报价" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(progress).toHaveLength(9);
  });
});

describe("get_unrealized_pnl", () => {
  it("acceptance 2 and 3: account totals and every position, values unchanged, null kept, no lots or Greeks", async () => {
    const { client, requests } = await pnlClient();
    const result = await call(client, "get_unrealized_pnl", { accountId: 2 });
    expect(result.isError).toBeFalsy();
    const quote = (price: string) => ({
      price,
      source: "YAHOO",
      quoteTimeLocal: "2026-11-23T10:02:00",
      manual: false,
      manualEnteredAtLocal: null,
      fetchFailed: false,
      staleLabel: null,
    });
    const { asOfDate, ...summary } = SUMMARY;
    expect(parsed(result)).toEqual({
      accountId: 2,
      asOfDate,
      summary,
      options: [
        { ...P1_ROW, optionQuote: P1_QUOTE, underlyingQuote: quote("53.10") },
        { ...P4_ROW, optionQuote: P4_QUOTE, underlyingQuote: quote("53.10") },
      ],
      stocks: [{ ...STOCK_ROW, quote: quote("62.00") }],
      marketData: {
        stale: false,
        warning: null,
        lastSuccessAtLocal: "2026-11-23T10:02:00",
        lastAttemptAtLocal: "2026-11-23T10:02:00",
        lastRefreshAtLocal: "2026-11-23T10:02:00",
        refreshAvailableAt: "2026-11-23T15:03:00Z",
        refreshAllowed: false,
      },
    });
    // 只读：不触发刷新
    expect(summarizeRequests(requests)).toEqual([
      ["GET", "/api/positions/unrealized-summary", "2"],
      ["GET", "/api/option-positions", "2"],
      ["GET", "/api/stock-positions", "2"],
      ["GET", "/api/market-data/status", null],
    ]);
  });

  it("acceptance 2: an account without positions gives empty lists and the backend's 0.00 totals", async () => {
    const zero = group("0.00", "0.00", 0);
    const { client } = await pnlClient({
      "/api/positions/unrealized-summary": { asOfDate: "2026-11-23", option: zero, stock: zero, total: zero, excludedLabel: null },
      "/api/option-positions": { positions: [] },
      "/api/stock-positions": { positions: [] },
    });
    const result = await call(client, "get_unrealized_pnl", { accountId: 1 });
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toMatchObject({
      accountId: 1,
      summary: { option: zero, stock: zero, total: zero, excludedLabel: null },
      options: [],
      stocks: [],
    });
  });

  it("acceptance 9: an unknown account is a failure with 404 ACCOUNT_NOT_FOUND", async () => {
    const notFound = (path: string) => backendError(404, "ACCOUNT_NOT_FOUND", "账户不存在", path);
    const { client } = await pnlClient({
      "/api/positions/unrealized-summary": notFound("/api/positions/unrealized-summary"),
      "/api/option-positions": notFound("/api/option-positions"),
      "/api/stock-positions": notFound("/api/stock-positions"),
    });
    const result = await call(client, "get_unrealized_pnl", { accountId: 999 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 404, code: "ACCOUNT_NOT_FOUND", message: "账户不存在" });
  });

  it.each(Object.keys(BODIES))("one failing request fails the whole tool: %s", async (path) => {
    const { client } = await pnlClient({ [path]: backendError(500, "INTERNAL_ERROR", "Internal server error", path) });
    const result = await call(client, "get_unrealized_pnl", { accountId: 2 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 500, path });
  });

  const { unrealizedPnl: _dropped, ...rowWithoutPnl } = P1_ROW;
  it.each([
    ["summary group missing", { "/api/positions/unrealized-summary": { ...SUMMARY, total: null } }],
    ["positions not an array", { "/api/option-positions": {} }],
    ["position row is not an object", { "/api/stock-positions": { positions: [1] } }],
    ["field missing in a row", { "/api/option-positions": { positions: [optionRow(rowWithoutPnl, P1_QUOTE)] } }],
    ["quote missing", { "/api/stock-positions": { positions: [STOCK_ROW] } }],
    ["status is empty", { "/api/market-data/status": {} }],
  ])("an unexpected backend response is a failure: %s", async (_name, overrides) => {
    const { client } = await pnlClient(overrides);
    const result = await call(client, "get_unrealized_pnl", { accountId: 2 });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("结构不符合约定");
  });

  it.each([{}, { accountId: "2" }, { accountId: "ALL" }, { accountId: 2, symbol: "QRTV" }])(
    "invalid parameters are refused without a request: %j",
    async (args) => {
      const { client, requests } = await pnlClient();
      expect((await call(client, "get_unrealized_pnl", args)).isError).toBe(true);
      expect(requests).toHaveLength(0);
    },
  );
});

describe("backend not running (acceptance 9, Q286)", () => {
  it.each([
    ["refresh_quotes", {}],
    ["get_unrealized_pnl", { accountId: 2 }],
  ])("%s: the Chinese hint without a stack; works once the backend is up", async (name, args) => {
    let up = false;
    const { fetch } = fakeFetch((req) => {
      if (!up) throw new TypeError("fetch failed");
      return json(200, req.path === REFRESH ? ALL_OK : BODIES[req.path]);
    });
    const client = await connect({ apiUrl: LOCAL, fetch });
    const down = await call(client, name, args);
    expect(down.isError).toBe(true);
    expect(text(down)).toBe("Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd");
    up = true;
    expect((await call(client, name, args)).isError).toBeFalsy();
  });
});
