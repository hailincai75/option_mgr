import { describe, expect, it } from "vitest";
import { connected, describeFailures, run, set, type Bodies, type Json, type WrongValue } from "./accountHarness.js";
import { backendError, parsed, text } from "./helpers.js";

// FEAT-071：到期提醒、展期链、账户表现。标的、账户、金额均为虚构（FEAT-065 场景 D、FEAT-024 场景 R、FEAT-066 场景 W）
const ALERTS = "get_expiration_alerts";
const ROLLS = "list_roll_chains";
const PERFORMANCE = "get_account_performance";
const TOOLS = [ALERTS, ROLLS, PERFORMANCE];
// ---------------------------------------------------------------- 夹具

const alertRow = (contractLabel: string, extra: Json = {}): Json => ({
  accountId: 1, accountName: "甲", symbol: contractLabel.split(" ")[0], expirationDate: "2026-12-31", strike: "50",
  optionType: "PUT", contractLabel, direction: "SHORT", contracts: 1, multiplier: 100, group: "ATTENTION", far: false,
  reasons: [], dte: 3, daysPastExpiration: 0, remainingTradingDays: 3, phase: "UPCOMING",
  statusLabel: "3 天后到期（3 个交易日）", expiryFilter: "7", moneyness: null, moneynessLabel: null, difference: null,
  quote: null, settlement: null, coveredShares: null, uncoveredContracts: null, uncoveredShares: null,
  availableShares: null, uncoveredShortfallAt: null, uncoveredShortfallAtLocal: null, uncoveredShortfallHeldShares: null,
  adjusted: false, adjustmentLabel: null, deliverableSymbol: "ZEXA", tags: [], ...extra,
});
const N1 = alertRow("ZEXA 2026-12-31 50 P", {
  moneyness: "ITM", moneynessLabel: "价内 2.00（4.00%）", reasons: [{ code: "IN_THE_MONEY", label: "价内" }],
  tags: [{ code: "NEAR_STRIKE", label: "接近行权价" }],
  quote: {
    symbol: "ZEXA", price: "48.00", source: "YAHOO", quoteTime: "2026-12-28T15:45:00Z",
    quoteTimeLocal: "2026-12-28T10:45:00", stale: false, label: "ZEXA 48.00（12-28 10:45）",
  },
  settlement: {
    type: "ASSIGNMENT", stockSide: "BUY", cashToPay: "5000.00", shares: 100,
    label: "若被指派：付 5,000.00，买入 100 股", note: null,
  },
});
const alertsBody = (attention: Json[], upcoming: Json[], label: string | null = null): Json => ({
  asOf: "2026-12-28T16:05:00Z", asOfLocal: "2026-12-28T11:05:00", asOfDate: "2026-12-28",
  attentionCount: attention.length, upcomingCount: upcoming.length, totalCount: attention.length + upcoming.length,
  attention, upcoming, unjudged: { total: label ? 1 : 0, noQuoteCount: 0, quoteStaleCount: 0, cashPendingCount: 0, label },
});
const ATTENTION = ["IXQZ 2026-12-24 20 P", "ZEXA 2026-12-31 48.5 C", "", "QRTV 2027-01-15 35 P"].map((l) =>
  l === "" ? N1 : alertRow(l),
);
const alerts: Bodies = {
  "/api/expiration-alerts": (id) =>
    id === "1"
      ? alertsBody(ATTENTION, [alertRow("QRTV 2026-12-31 32 C"), alertRow("QRTV 2027-01-04 30 P")],
          "另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个")
      : alertsBody([alertRow("ZEXA 2026-12-28 45 P", { statusLabel: "今天到期" })], []),
};

const rollRow = (tradeId: number, rollNumber: number | null, rollNetAmount: string | null): Json => ({
  tradeId, type: "OPEN", typeLabel: "开仓", action: "STO", tradedAt: "2026-11-18T15:05:00Z",
  tradedAtLocal: "2026-11-18T10:05:00", symbol: "ZEXA", expirationDate: "2026-12-18", strike: "52", optionType: "CALL",
  contractLabel: "ZEXA 2026-12-18 52 C", adjustedContractLabel: null, splitRatio: null, contracts: 1,
  cashChange: "150.35", realizedPnl: null, rollNumber, rollNetAmount, links: [],
});
const chain = (chainId: string, symbol: string, extra: Json = {}): Json => ({
  chainId, accountId: 1, accountName: "甲", symbol, optionType: "CALL", direction: "SHORT", status: "IN_PROGRESS",
  endReason: null, statusLabel: "进行中", rollCount: 1, cumulativeNet: "0.00", realizedPnl: "0.00", currentPnl: null,
  currentPnlStatus: "NO_QUOTE", currentPnlLabel: "无报价", finalPnl: null, openContracts: [],
  startedAt: "2026-10-20T14:00:00Z", startDate: "2026-10-20", endedAt: null, endDate: null, rows: [], ...extra,
});
const ZEXA_CHAIN = chain("R1", "ZEXA", {
  rollCount: 2, cumulativeNet: "244.75", realizedPnl: "54.40", currentPnl: "124.75", currentPnlStatus: "OK",
  currentPnlLabel: null,
  openContracts: [{
    symbol: "ZEXA", expirationDate: "2027-01-15", strike: "52", optionType: "CALL", contractLabel: "ZEXA 2027-01-15 52 C",
    adjustmentLabel: null, direction: "SHORT", contracts: 1, unrealizedPnl: "70.35", unrealizedStatus: "OK",
    unrealizedLabel: null,
  }],
  rows: [rollRow(1, null, null), rollRow(3, 1, "29.70"), rollRow(4, 1, "29.70"), rollRow(5, 2, "129.70"), rollRow(6, 2, "129.70")],
});
const ended = (chainId: string, symbol: string, label: string, finalPnl: string) =>
  chain(chainId, symbol, {
    status: "ENDED", endReason: "ASSIGNED", statusLabel: label, finalPnl, currentPnlStatus: null, currentPnlLabel: null,
    endedAt: "2026-12-18T21:00:00Z", endDate: "2026-12-18",
  });
const trade = (tradeId: number, contractLabel: string): Json => ({
  tradeId, action: "BTC", tradedAt: "2026-11-16T15:00:00Z", tradedAtLocal: "2026-11-16T10:00:00", symbol: "QRTV",
  expirationDate: "2026-11-20", strike: "45", optionType: "PUT", contractLabel, contracts: 1, cashChange: "-90.65",
});
const SUGGESTION = { close: trade(8, "QRTV 2026-11-20 45 P"), candidates: [trade(9, "QRTV 2026-12-18 44 P")] };
const rolls = (first: Json[] = [ZEXA_CHAIN]): Bodies => ({
  "/api/option-rolls/chains": (id) => ({
    asOfDate: "2026-12-28",
    chains: id === "1" ? first
      : [chain("R30", "QFZ", { cumulativeNet: "55.05" }), ended("R33", "ZWLK", "已结束 · 作废", "85.05")],
  }),
  "/api/option-rolls/suggestions": (id) => ({ count: id === "1" ? 4 : 0, items: id === "1" ? Array(4).fill(SUGGESTION) : [] }),
});
const WITH_ENDED = [ZEXA_CHAIN, ended("R7", "QRTV", "已结束 · 被指派", "80.05")];

const point = (date: string, totalValue: string | null, cumulativePnl: string | null): Json => ({
  date, status: totalValue === null ? "GAP" : "OK", totalValue, cash: "1.00", stockMarketValue: null,
  optionMarketValue: null, netInvested: "28000.00", cumulativePnl,
  reasons: totalValue === null
    ? [{ code: "NO_CLOSE_RECORD", accountId: 1, accountName: "甲", holding: null, priceDate: null, message: "当天没有收盘记录" }]
    : [],
});
const source = (realizedPnl: string, unrealizedPnlChange: string, pnl: string): Json => ({
  realizedPnl, unrealizedPnlChange, unrealizedPnlFrom: "0.00", unrealizedPnlTo: "0.00", pnl,
});
const LATEST = { date: "2026-12-18", status: "OK", totalValue: "28088.05", netInvested: "28000.00", cumulativePnl: "88.05" };
const BREAKDOWN = {
  from: LATEST, to: LATEST, change: { totalValue: "0.00", netInvested: "0.00", cumulativePnl: "39.35" },
  stock: source("0.00", "-150.00", "-150.00"), option: source("188.05", "1.30", "189.35"),
  total: source("188.05", "-148.70", "39.35"),
  dividends: null, interest: null, accountFees: null, pendingFraction: null, unclassified: null,
};
const EMPTY_SUMMARY = {
  valuedCount: 0, estimatedCount: 0, gapCount: 0, latest: null, rangePnl: null, rangePnlFromDate: null,
  rangePnlToDate: null, breakdown: null,
};
const history = (first: Json = {}): Bodies => ({
  "/api/account-value-history": (id) => ({
    asOfDate: "2026-12-18", range: "ALL", startDate: id === "1" ? "2026-12-14" : null, endDate: "2026-12-18",
    period: {}, firstValuedDate: null, lastValuedDate: null,
    summary: id === "1"
      ? {
          valuedCount: 4, estimatedCount: 0, gapCount: 1, latest: LATEST, rangePnl: "39.35",
          rangePnlFromDate: "2026-12-14", rangePnlToDate: "2026-12-18", breakdown: BREAKDOWN, ...first,
        }
      : EMPTY_SUMMARY,
    points: id === "1"
      ? [
          point("2026-12-14", "30048.70", "48.70"), point("2026-12-15", "27928.05", "-71.95"),
          point("2026-12-16", "28078.05", "78.05"), point("2026-12-17", null, null), point("2026-12-18", "28088.05", "88.05"),
        ]
      : [],
  }),
});

const SCENARIO: Record<string, Bodies> = { [ALERTS]: alerts, [ROLLS]: rolls(), [PERFORMANCE]: history() };

// ---------------------------------------------------------------- 到期提醒

describe(ALERTS, () => {
  it("acceptance 1: groups, order and texts per account, only the agreed fields", async () => {
    const { accounts, requests, result } = await run(ALERTS, alerts);
    expect(Object.keys(parsed(result) as Json)).toEqual(["accounts"]);
    expect(accounts).toHaveLength(2);
    expect(accounts[0]).toMatchObject({
      accountId: 1, accountName: "甲", asOfLocal: "2026-12-28T11:05:00", attentionCount: 4, upcomingCount: 2,
    });
    expect((accounts[0]!["attention"] as Json[]).map((r) => r["contractLabel"])).toEqual(ATTENTION.map((r) => r["contractLabel"]));
    expect((accounts[0]!["attention"] as Json[])[2]).toEqual({
      contractLabel: "ZEXA 2026-12-31 50 P", symbol: "ZEXA", expirationDate: "2026-12-31", strike: "50",
      optionType: "PUT", direction: "SHORT", contracts: 1, dte: 3, remainingTradingDays: 3, phase: "UPCOMING",
      statusLabel: "3 天后到期（3 个交易日）", moneyness: "ITM", moneynessLabel: "价内 2.00（4.00%）",
      quote: { symbol: "ZEXA", price: "48.00", quoteTimeLocal: "2026-12-28T10:45:00", stale: false, label: "ZEXA 48.00（12-28 10:45）" },
      settlement: { type: "ASSIGNMENT", cashToPay: "5000.00", shares: 100, label: "若被指派：付 5,000.00，买入 100 股", note: null },
      coveredShares: null, uncoveredContracts: null, uncoveredShares: null, uncoveredShortfallAtLocal: null,
      uncoveredShortfallHeldShares: null, reasons: ["价内"], tags: ["接近行权价"], adjusted: false, adjustmentLabel: null,
    });
    expect(accounts[1]).toMatchObject({ accountId: 2, attentionCount: 1, upcoming: [], unjudgedLabel: null });
    expect(requests.map((r) => [r.method, r.path, r.headers["x-account-id"]])).toEqual([
      ["GET", "/api/accounts", undefined],
      ["GET", "/api/expiration-alerts", "1"],
      ["GET", "/api/expiration-alerts", "2"],
    ]);
  });

  it("acceptance 2: one account with its unjudged label; an unknown account fails with 404", async () => {
    const { accounts } = await run(ALERTS, alerts, { accountId: 1 });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!["unjudgedLabel"]).toBe("另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个");
    const { result } = await run(ALERTS, alerts, { accountId: 999 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 404, code: "ACCOUNT_NOT_FOUND" });
  });
});

// ---------------------------------------------------------------- 展期链

describe(ROLLS, () => {
  it("acceptance 3: in progress by default, no rows, suggestions and ended count", async () => {
    const { accounts, result, requests } = await run(ROLLS, rolls());
    expect(parsed(result)).toMatchObject({ page: 1, size: 20 });
    expect(accounts[0]).toMatchObject({ inProgressCount: 1, endedCount: 0, totalItems: 1, remaining: 0 });
    expect(accounts[0]).not.toHaveProperty("message");
    expect(accounts[0]!["chains"]).toEqual([{
      chainId: "R1", symbol: "ZEXA", optionType: "CALL", direction: "SHORT", status: "IN_PROGRESS", statusLabel: "进行中",
      rollCount: 2, cumulativeNet: "244.75", realizedPnl: "54.40", currentPnl: "124.75", currentPnlLabel: null, finalPnl: null,
      openContracts: [{
        contractLabel: "ZEXA 2027-01-15 52 C", contracts: 1, direction: "SHORT", adjustmentLabel: null,
        unrealizedPnl: "70.35", unrealizedLabel: null,
      }],
      startDate: "2026-10-20", endDate: null,
    }]);
    const suggestions = accounts[0]!["suggestions"] as Json[];
    expect(suggestions).toHaveLength(4);
    expect(suggestions[0]!["close"]).toEqual({
      tradeId: 8, action: "BTC", tradedAtLocal: "2026-11-16T10:00:00", contractLabel: "QRTV 2026-11-20 45 P",
      contracts: 1, cashChange: "-90.65",
    });
    expect(accounts[1]).toMatchObject({
      inProgressCount: 1, endedCount: 1, suggestions: [],
      chains: [{ symbol: "QFZ", cumulativeNet: "55.05", currentPnl: null, currentPnlLabel: "无报价" }],
    });
    expect(requests.every((r) => r.method === "GET" && r.url.search === "")).toBe(true);
  });

  it("acceptance 4: status, symbol with rows, paging", async () => {
    const bodies = rolls(WITH_ENDED);
    const one = async (args: Json) => (await run(ROLLS, bodies, { accountId: 1, ...args })).accounts[0]!;

    expect(await one({ status: "ENDED" })).toMatchObject({
      inProgressCount: 1, endedCount: 1, totalItems: 1,
      chains: [{ symbol: "QRTV", statusLabel: "已结束 · 被指派", finalPnl: "80.05", endDate: "2026-12-18" }],
    });

    const zexa = await one({ symbol: " zexa ", includeRows: true });
    expect(zexa).toMatchObject({ inProgressCount: 1, endedCount: 0 });
    expect(zexa["suggestions"]).toHaveLength(4);
    const rows = (zexa["chains"] as Json[])[0]!["rows"] as Json[];
    expect(rows.map((r) => r["rollNetAmount"])).toEqual([null, "29.70", "29.70", "129.70", "129.70"]);
    expect(rows[0]).not.toHaveProperty("links");

    const first = await one({ status: "ALL", size: 1 });
    expect(first).toMatchObject({ totalItems: 2, remaining: 1, message: "还有 1 条没有列出，用 page: 2 继续查看" });
    expect((first["chains"] as Json[]).map((c) => c["symbol"])).toEqual(["ZEXA"]);
    const past = await one({ status: "ALL", size: 1, page: 3 });
    expect(past).toMatchObject({ totalItems: 2, remaining: 0, chains: [] });
    expect(past).not.toHaveProperty("message");
  });

  it("an unknown chain status is not counted as ended or in progress", async () => {
    const { result } = await run(ROLLS, rolls([chain("R1", "ZEXA", { status: "PAUSED" })]));
    expect(text(result)).toContain("结构不符合约定");
  });
});

// ---------------------------------------------------------------- 账户表现

describe(PERFORMANCE, () => {
  const summary = {
    accountId: 1, accountName: "甲", startDate: "2026-12-14", endDate: "2026-12-18", latest: LATEST,
    rangePnl: "39.35", rangePnlFromDate: "2026-12-14", rangePnlToDate: "2026-12-18",
    breakdown: {
      stock: { realizedPnl: "0.00", unrealizedPnlChange: "-150.00", pnl: "-150.00" },
      option: { realizedPnl: "188.05", unrealizedPnlChange: "1.30", pnl: "189.35" },
      total: { realizedPnl: "188.05", unrealizedPnlChange: "-148.70", pnl: "39.35" },
      dividends: null, interest: null, accountFees: null, pendingFraction: null, unclassified: null,
    },
    valuedCount: 4, estimatedCount: 0, gapCount: 1,
  };

  it("acceptance 5: only the summary by default; nulls of an account without records are kept", async () => {
    const { result, requests } = await run(PERFORMANCE, history());
    expect(parsed(result)).toEqual({
      range: "ALL",
      accounts: [summary, { accountId: 2, accountName: "乙", startDate: null, endDate: "2026-12-18", ...EMPTY_SUMMARY }],
    });
    expect(requests.filter((r) => r.path === "/api/account-value-history").map((r) => r.url.search)).toEqual(["?range=ALL", "?range=ALL"]);
  });

  it("acceptance 6: passes the range and dates on; the backend's 400 comes back unchanged", async () => {
    const custom = { range: "CUSTOM", startDate: "2026-12-14", endDate: "2026-12-15" };
    const { requests } = await run(PERFORMANCE, history(), { accountId: 1, ...custom });
    expect(Object.fromEntries(requests.at(-1)!.url.searchParams)).toEqual(custom);

    const details = [{ field: "range", message: "只有自定义范围可以指定开始 / 结束日期" }];
    const rejected = await run(PERFORMANCE, {
      "/api/account-value-history": (_id, req) => backendError(400, "VALIDATION_ERROR", "Request validation failed", req.path, details),
    }, { range: "THIS_YEAR", startDate: "2026-12-14" });
    expect(rejected.result.isError).toBe(true);
    expect(parsed(rejected.result)).toMatchObject({ httpStatus: 400, code: "VALIDATION_ERROR", details });
  });

  it("acceptance 7: daily values newest first, paged; the summary does not change", async () => {
    const { result } = await run(PERFORMANCE, history(), { accountId: 1, includeDaily: true, size: 2 });
    expect(parsed(result)).toEqual({
      range: "ALL", page: 1, size: 2,
      accounts: [{
        ...summary, totalItems: 5, remaining: 3, message: "还有 3 条没有列出，用 page: 2 继续查看",
        days: [
          { ...LATEST, reasons: [] },
          { date: "2026-12-17", status: "GAP", totalValue: null, netInvested: "28000.00", cumulativePnl: null, reasons: ["当天没有收盘记录"] },
        ],
      }],
    });
    const last = (await run(PERFORMANCE, history(), { accountId: 1, includeDaily: true, size: 2, page: 3 })).accounts[0]!;
    expect((last["days"] as Json[]).map((d) => d["date"])).toEqual(["2026-12-14"]);
    expect(last["remaining"]).toBe(0);
    expect(last).not.toHaveProperty("message");
  });

  // stock + option + 五项 = total.pnl = rangePnl：−150.00 + 189.35 + 45.00 + 3.20 − 25.00 − 40.00 + 1.00 = 23.55
  it("the other sources and an unclassified difference are returned; total.pnl already contains them", async () => {
    const others = { dividends: "45.00", interest: "3.20", accountFees: "-25.00", pendingFraction: "-40.00", unclassified: "1.00" };
    const breakdown = { ...BREAKDOWN, ...others, total: source("188.05", "-148.70", "23.55") };
    const { accounts } = await run(PERFORMANCE, history({ rangePnl: "23.55", breakdown }));
    expect(accounts[0]).toMatchObject({ rangePnl: "23.55", breakdown: { ...others, total: { pnl: "23.55" } } });
  });

  it.each([{ page: 1 }, { size: 5 }, { page: 2, includeDaily: false }])("%j without includeDaily is refused", async (args) => {
    const { result, requests } = await run(PERFORMANCE, history(), args);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("page、size 只用于每日数据，请同时传 includeDaily: true");
    expect(requests).toEqual([]);
  });
});

// ---------------------------------------------------------------- 共同规则（验收 8、9）

const WRONG: Record<string, WrongValue[]> = {
  [ALERTS]: [
    ["/api/expiration-alerts", set((b) => (b.attention = null))],
    ["/api/expiration-alerts", set((b) => (b.attentionCount = "4"))],
    ["/api/expiration-alerts", set((b) => (b.attention[0].settlement = { type: "ASSIGNMENT", cashToPay: 5000, shares: 100, label: "", note: null }))],
  ],
  [ROLLS]: [
    ["/api/option-rolls/chains", set((b) => (b.chains = {}))],
    ["/api/option-rolls/chains", set((b) => (b.chains[0].cumulativeNet = 244.75))],
    ["/api/option-rolls/suggestions", set((b) => (b.items = "none"))],
  ],
  [PERFORMANCE]: [
    ["/api/account-value-history", set((b) => (b.points = null))],
    ["/api/account-value-history", set((b) => (b.summary.rangePnl = 39.35))],
    ["/api/account-value-history", set((b) => (b.summary.gapCount = "1"))],
  ],
};

for (const tool of TOOLS) describeFailures(tool, SCENARIO[tool]!, WRONG[tool]!);

describe("parameters", () => {
  it.each([
    [ROLLS, { page: 0 }, "page 请用从 1 开始的整数"],
    [ROLLS, { page: 1.5 }, "page 请用从 1 开始的整数"],
    [ROLLS, { size: 0 }, "size 请用 1 到 100 的整数"],
    [ROLLS, { size: 101 }, "size 请用 1 到 100 的整数"],
    [ROLLS, { status: "OPEN" }, "status 只能是 IN_PROGRESS、ENDED、ALL"],
    [PERFORMANCE, { includeDaily: true, size: 101 }, "size 请用 1 到 100 的整数"],
    [PERFORMANCE, { range: "LAST_WEEK" }, "range 只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM"],
  ] as const)("%s %j is refused without a request", async (tool, args, message) => {
    const { result, requests } = await run(tool, SCENARIO[tool]!, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(requests).toEqual([]);
  });
});

describe("tools/list (acceptance 9)", () => {
  const list = async () => (await (await connected({})).client.listTools()).tools;

  it.each([
    [ALERTS, ["accountId"], ["refresh_quotes", "报价已过期", "价内不等于已被指派", "由用户或券商确认", "没有除息日数据", "不给操作建议", "list_option_positions", "get_unrealized_pnl", "最多顺便查一次"]],
    [ROLLS, ["accountId", "status", "symbol", "includeRows", "page", "size"], ["不等于已赚到的钱", "不要相加", "不含股票盈亏", "网页策略页的「展期链」确认", "不能确认或忽略", "还有多少条", "list_option_positions"]],
    [PERFORMANCE, ["accountId", "range", "startDate", "endDate", "includeDaily", "page", "size"], ["带上日期", "两者不要相减", "不是盈亏", "不影响 rangePnl", "total.pnl 已包含股息、利息、费用、待入账零股和未归类差额，不要再加一次。", "不是 0", "两个有总值的日子", "不要相加当作网页「全部账户」的数字", "get_period_pnl", "get_unrealized_pnl"]],
  ])("%s is read-only, has only optional parameters and says every point", async (name, parameters, phrases) => {
    const tool = (await list()).find((t) => t.name === name)!;
    expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual(parameters);
    expect(tool.inputSchema.required ?? []).toEqual([]);
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true, openWorldHint: false });
    for (const phrase of phrases) expect(tool.description).toContain(phrase);
    expect(tool.description!.length).toBeLessThan(2048);
  });

  it.each(["list_option_positions", "get_unrealized_pnl", "get_period_pnl"])("%s asks to check the alerts once (Q372)", async (name) => {
    const description = (await list()).find((t) => t.name === name)!.description!;
    expect(description).toContain(
      "本次对话还没查过到期提醒时，顺便调一次 get_expiration_alerts，有需关注的就告诉用户；每次对话最多一次。",
    );
    expect(description.length).toBeLessThan(2048);
  });
});
