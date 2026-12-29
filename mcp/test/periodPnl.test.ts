import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../src/backend.js";
import { periodStarts } from "../src/periodPnl.js";
import { backendError, call, connect, fakeFetch, json, parsed, text, type RecordedRequest } from "./helpers.js";

// 场景 S（FEAT-057）：账户 1 默认账户、2 小账户、3 空账户；标的均为虚构
const LOCAL = "http://localhost:8080";
const ACCOUNTS = [
  { id: 1, name: "默认账户", brokerNote: null, createdAt: "2025-12-01T15:00:00Z" },
  { id: 2, name: "小账户", brokerNote: "券商 B", createdAt: "2025-12-01T15:05:00Z" },
  { id: 3, name: "空账户", brokerNote: null, createdAt: "2025-12-01T15:06:00Z" },
];

type Part = [count: number, pnl: string];
const part = ([closedCount, realizedPnl]: Part) => ({ closedCount, realizedPnl });
/** income：该周期的股息、利息（FEAT-070） */
const figures = (option: Part, stock: Part, total: Part, income: [dividends: string | null, interest: string | null] = [null, null]) => ({
  closedCount: total[0],
  realizedPnlTotal: total[1],
  option: part(option),
  stock: part(stock),
  dividends: income[0],
  interest: income[1],
});
type Figures = ReturnType<typeof figures>;
/** 工具返回的周期：股息、利息的 null 换成 "0.00"，其余原样 */
const shown = (f: Figures) => ({ ...f, dividends: f.dividends ?? "0.00", interest: f.interest ?? "0.00" });
const EMPTY = figures([0, "0.00"], [0, "0.00"], [0, "0.00"]);
const A1 = figures([1, "-12.50"], [0, "0.00"], [1, "-12.50"]);

/** 账户 → 周期起点 → 后端数字（asOfDate 2026-12-03） */
const REALIZED: Record<string, Record<string, object>> = {
  "1": { "2026-12-01": A1, "2026-10-01": A1, "2026-01-01": A1 },
  "2": {
    "2026-12-01": figures([2, "50.25"], [1, "50.00"], [3, "100.25"]),
    "2026-10-01": figures([4, "87.60"], [2, "180.50"], [6, "268.10"]),
    "2026-01-01": figures([6, "122.60"], [2, "180.50"], [8, "303.10"], ["70.00", "3.20"]),
  },
};

const group = (marketValue: string, unrealizedPnl: string, includedCount: number) => ({
  marketValue,
  unrealizedPnl,
  includedCount,
  noQuoteCount: 0,
  expiredPendingCount: 0,
});
const unrealized = (accountId: string, asOfDate: string) => {
  const zero = group("0.00", "0.00", 0);
  return accountId === "2"
    ? {
        asOfDate,
        option: group("-95.00", "23.70", 1),
        stock: group("1062.00", "62.00", 1),
        total: group("967.00", "85.70", 2),
        excludedLabel: null,
      }
    : { asOfDate, option: zero, stock: zero, total: zero, excludedLabel: null };
};

interface Backend {
  asOfDate?: unknown;
  /** 未实现盈亏读取时后端的美东今天（跨午夜） */
  laterDate?: string;
  /** 返回非 undefined 时代替正常响应 */
  override?: (req: RecordedRequest) => Response | Promise<Response> | undefined;
}

function backend({ asOfDate = "2026-12-03", laterDate, override }: Backend = {}) {
  return fakeFetch((req) => {
    const replaced = override?.(req);
    if (replaced !== undefined) return replaced;
    const account = req.headers["x-account-id"] ?? "";
    const startDate = req.url.searchParams.get("startDate");
    const endDate = req.url.searchParams.get("endDate");
    switch (req.path) {
      case "/api/accounts":
        return json(200, ACCOUNTS);
      case "/api/dashboard":
        return json(200, { asOfDate, currentMonth: "2026-12", realizedPnl: { closedCount: 9, total: "790.60" } });
      case "/api/positions/unrealized-summary":
        return json(200, unrealized(account, laterDate ?? String(asOfDate)));
      case "/api/pnl-summary":
        return json(200, {
          startDate,
          endDate,
          ...(REALIZED[account]?.[startDate ?? ""] ?? EMPTY),
          symbolTable: [{ symbol: null, dividends: "5.00" }],
          allTime: { dividends: "999.00", interest: "999.00" },
          bySymbol: [{ symbol: "QRTV" }],
          byMonth: [{ month: "2026-12" }],
        });
      default: {
        const found = ACCOUNTS.find((a) => req.path === `/api/accounts/${a.id}`);
        return found ? json(200, found) : backendError(404, "ACCOUNT_NOT_FOUND", "Account 999 not found", req.path);
      }
    }
  });
}

async function run(options: Backend = {}, args: Record<string, unknown> = {}) {
  const { fetch, requests } = backend(options);
  const result = await call(await connect({ apiUrl: LOCAL, fetch }), "get_period_pnl", args);
  return { result, requests };
}

interface PeriodResult {
  asOfDate: string;
  accounts: (Record<"month" | "quarter" | "year", { startDate: string; endDate: string }> & {
    unrealized: { asOfDate: string };
  })[];
}

const expectedAccount = (id: number, name: string, periods: [Figures, Figures, Figures]) => ({
  accountId: id,
  accountName: name,
  month: { startDate: "2026-12-01", endDate: "2026-12-03", ...shown(periods[0]) },
  quarter: { startDate: "2026-10-01", endDate: "2026-12-03", ...shown(periods[1]) },
  year: { startDate: "2026-01-01", endDate: "2026-12-03", ...shown(periods[2]) },
  unrealized: unrealized(String(id), "2026-12-03"),
});
const ACCOUNT_2 = expectedAccount(2, "小账户", [
  figures([2, "50.25"], [1, "50.00"], [3, "100.25"]),
  figures([4, "87.60"], [2, "180.50"], [6, "268.10"]),
  figures([6, "122.60"], [2, "180.50"], [8, "303.10"], ["70.00", "3.20"]),
]);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("tools/list (acceptance 8)", () => {
  async function tool() {
    const { tools } = await (await connect({ apiUrl: LOCAL, fetch: backend().fetch })).listTools();
    return tools.find((t) => t.name === "get_period_pnl")!;
  }

  it("is read-only and has only the optional accountId", async () => {
    const { inputSchema, annotations } = await tool();
    expect(Object.keys(inputSchema.properties ?? {})).toEqual(["accountId"]);
    expect(inputSchema.required ?? []).toEqual([]);
    expect(annotations).toMatchObject({ readOnlyHint: true });
  });

  it.each([
    ["a", "不含仍持有的持仓；手续费已计入"],
    ["a", "已实现盈亏不含股息、利息，它们单独列出（dividends、interest），不要加进已实现"],
    ["a", "不含账户费用，费用用 get_pnl_by_symbol 看"], // FEAT-067
    ["b", "不要把它加进某个周期，也不要用它推算周期变化"],
    ["c", "平仓和卖出按成交日，作废按到期日，被指派 / 行权按其日期，都是美东；开仓收付的权利金在平仓前不计入"],
    ["d", "记 1 笔，盈亏 = 被覆盖开仓批次的开仓净额（含手续费），计入 option，归属被指派 / 行权日"],
    ["d", "权利金不计入股票成本或卖出实收：股票成本按行权价 × 股数 + 费用，卖出实收按行权价 × 股数 − 费用"],
    ["e", "一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用来算胜率"],
    ["f", "三个周期互相包含（今年含本季，本季含当月），不能相加；结果按账户分开，没有跨账户合计"],
    ["g", "已到期待处理的持仓还没有计入已实现盈亏，处理后会算到到期日或指派 / 行权日所在的周期"],
    ["h", "想要最新价先调 refresh_quotes，想看报价时间和各持仓明细用 get_unrealized_pnl"],
  ])("the description carries rule 8 %s: %s", async (_point, phrase) => {
    expect((await tool()).description).toContain(phrase);
  });
});

describe("figures", () => {
  it("acceptance 1 and 2: every account in backend order, values unchanged, no total over accounts", async () => {
    const { result, requests } = await run();
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual({
      asOfDate: "2026-12-03",
      accounts: [
        expectedAccount(1, "默认账户", [A1, A1, A1]),
        ACCOUNT_2,
        expectedAccount(3, "空账户", [EMPTY, EMPTY, EMPTY]),
      ],
    });
    // 只读；账户列表和美东今天各取一次；每个账户 3 个周期 + 1 份快照
    expect(requests.every((r) => r.method === "GET")).toBe(true);
    expect(requests.map((r) => r.path + r.url.search + " " + (r.headers["x-account-id"] ?? "-")).sort()).toEqual(
      [
        "/api/accounts -",
        "/api/dashboard 1",
        ...[1, 2, 3].flatMap((id) => [
          `/api/pnl-summary?startDate=2026-12-01&endDate=2026-12-03 ${id}`,
          `/api/pnl-summary?startDate=2026-10-01&endDate=2026-12-03 ${id}`,
          `/api/pnl-summary?startDate=2026-01-01&endDate=2026-12-03 ${id}`,
          `/api/positions/unrealized-summary ${id}`,
        ]),
      ].sort(),
    );
  });

  it("numbers are the backend's, not added up here; null stays null", async () => {
    const odd = { closedCount: 99, realizedPnlTotal: "7.77", option: part([1, "1.00"]), stock: { closedCount: 1, realizedPnl: null }, dividends: "2.00", interest: "0.00" };
    const { result } = await run(
      {
        override: (r) =>
          r.path === "/api/pnl-summary"
            ? json(200, { startDate: r.url.searchParams.get("startDate"), endDate: "2026-12-03", ...odd })
            : undefined,
      },
      { accountId: 2 },
    );
    expect(parsed(result)).toMatchObject({ accounts: [{ month: odd, quarter: odd, year: odd }] });
  });

  it("FEAT-070: dividends and interest of each period from the top level; null (none) is \"0.00\", other nulls stay", async () => {
    const { result } = await run({}, { accountId: 2 });
    const { month, quarter, year } = (parsed(result) as { accounts: Record<string, unknown>[] }).accounts[0]!;
    expect(month).toMatchObject({ dividends: "0.00", interest: "0.00", realizedPnlTotal: "100.25" });
    expect(quarter).toMatchObject({ dividends: "0.00", interest: "0.00" });
    expect(year).toMatchObject({ dividends: "70.00", interest: "3.20", realizedPnlTotal: "303.10" });
    expect(year).not.toHaveProperty("symbolTable");
  });

  it("acceptance 3: one account", async () => {
    const { result, requests } = await run({}, { accountId: 2 });
    expect(parsed(result)).toEqual({ asOfDate: "2026-12-03", accounts: [ACCOUNT_2] });
    expect(requests.slice(0, 2).map((r) => r.path)).toEqual(["/api/accounts/2", "/api/dashboard"]);
    expect(requests.slice(1).map((r) => r.headers["x-account-id"])).toEqual(["2", "2", "2", "2", "2"]);
  });

  it("acceptance 3: an unknown account is a failure with 404 ACCOUNT_NOT_FOUND", async () => {
    const { result, requests } = await run({}, { accountId: 999 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 404, code: "ACCOUNT_NOT_FOUND" });
    expect(requests).toHaveLength(1);
  });

  it("may be called without an arguments object", async () => {
    const client = await connect({ apiUrl: LOCAL, fetch: backend().fetch });
    expect((await client.callTool({ name: "get_period_pnl" })).isError).toBeFalsy();
  });

  it.each([{ accountId: "2" }, { accountId: "ALL" }, { accountId: 1.5 }, { startDate: "2026-01-01" }, { accountId: 2, month: "2026-11" }])(
    "invalid parameters are refused without a request: %j",
    async (args) => {
      const { result, requests } = await run({}, args);
      expect(result.isError).toBe(true);
      expect(requests).toHaveLength(0);
    },
  );
});

describe("periods (acceptance 6)", () => {
  const CASES = [
    ["2026-03-31", "2026-03-01", "2026-01-01", "2026-01-01"],
    ["2026-04-01", "2026-04-01", "2026-04-01", "2026-01-01"],
    ["2026-06-30", "2026-06-01", "2026-04-01", "2026-01-01"],
    ["2026-07-01", "2026-07-01", "2026-07-01", "2026-01-01"],
    ["2026-09-30", "2026-09-01", "2026-07-01", "2026-01-01"],
    ["2026-12-31", "2026-12-01", "2026-10-01", "2026-01-01"],
    ["2027-01-01", "2027-01-01", "2027-01-01", "2027-01-01"],
    ["2028-02-29", "2028-02-01", "2028-01-01", "2028-01-01"],
  ] as const;

  it.each(CASES)("%s: month %s, quarter %s, year %s", (asOfDate, month, quarter, year) => {
    expect(periodStarts(asOfDate)).toEqual({ month, quarter, year });
  });

  it.each([null, undefined, 20261203, "", "2026-13-01", "2026-12-00", "2026-12-03T00:00:00Z", "12/03/2026"])(
    "%j is not a date",
    (value) => expect(periodStarts(value)).toBeNull(),
  );

  it.each([
    ["Pacific/Kiritimati", "2031-05-17T12:00:00Z"],
    ["Pacific/Pago_Pago", "2019-08-01T00:30:00Z"],
  ])("the local time zone %s and clock %s change nothing", async (zone, now) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    expect(new Date().getFullYear()).not.toBe(2026);
    for (const [asOfDate, month, quarter, year] of CASES) {
      const { result } = await run({ asOfDate });
      const data = parsed(result) as PeriodResult;
      expect(data.asOfDate).toBe(asOfDate);
      for (const account of data.accounts) {
        expect([account.month.startDate, account.quarter.startDate, account.year.startDate]).toEqual([month, quarter, year]);
        expect([account.month.endDate, account.quarter.endDate, account.year.endDate]).toEqual([asOfDate, asOfDate, asOfDate]);
      }
    }
  });

  it("the backend passes midnight while reading: all periods keep the first date, the snapshot has its own", async () => {
    const { result, requests } = await run({ asOfDate: "2026-12-31", laterDate: "2027-01-01" });
    const data = parsed(result) as PeriodResult;
    expect(data.asOfDate).toBe("2026-12-31");
    expect(data.accounts).toHaveLength(3);
    for (const account of data.accounts) {
      expect(account).toMatchObject({
        month: { startDate: "2026-12-01", endDate: "2026-12-31" },
        quarter: { startDate: "2026-10-01", endDate: "2026-12-31" },
        year: { startDate: "2026-01-01", endDate: "2026-12-31" },
        unrealized: { asOfDate: "2027-01-01" },
      });
    }
    expect(requests.filter((r) => r.path === "/api/dashboard")).toHaveLength(1);
  });
});

describe("failures (acceptance 7)", () => {
  const isAccount2Quarter = (r: RecordedRequest) =>
    r.path === "/api/pnl-summary" && r.headers["x-account-id"] === "2" && r.url.searchParams.get("startDate") === "2026-10-01";

  it("account 2's quarter returns 500: the whole tool fails, without account 1's figures or a retry", async () => {
    const { result, requests } = await run({
      override: (r) => (isAccount2Quarter(r) ? backendError(500, "INTERNAL_ERROR", "Internal server error", r.path) : undefined),
    });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 500, code: "INTERNAL_ERROR", path: "/api/pnl-summary" });
    expect(text(result)).not.toContain("-12.50");
    expect(requests.filter(isAccount2Quarter)).toHaveLength(1);
  });

  it("account 2's quarter does not answer: the whole tool fails after 15 seconds", async () => {
    const { fetch: normal } = backend();
    let hanging = 0;
    const fetch: FetchLike = (input, init) => {
      const url = new URL(input);
      const account = new Headers(init?.headers).get("x-account-id");
      if (url.pathname !== "/api/pnl-summary" || account !== "2" || url.searchParams.get("startDate") !== "2026-10-01") {
        return normal(input, init);
      }
      hanging++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason as Error));
      });
    };
    const client = await connect({ apiUrl: LOCAL, fetch });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let result: Awaited<ReturnType<typeof call>> | undefined;
    void call(client, "get_period_pnl").then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result?.isError).toBe(true);
    expect(text(result!)).toBe(
      "Option Manager 后端没有响应（http://localhost:8080 超时），请确认后端正在运行（start.cmd）后重试",
    );
    expect(hanging).toBe(1);
  });

  it.each(["/api/accounts", "/api/dashboard", "/api/positions/unrealized-summary"])(
    "a failing %s fails the whole tool",
    async (path) => {
      const { result } = await run({
        override: (r) => (r.path === path ? backendError(500, "INTERNAL_ERROR", "Internal server error", path) : undefined),
      });
      expect(result.isError).toBe(true);
      expect(parsed(result)).toMatchObject({ httpStatus: 500, path });
    },
  );

  it.each([
    ["accounts not an array", "/api/accounts", {}],
    ["no accounts", "/api/accounts", []],
    ["account without a name", "/api/accounts", [{ id: 1 }]],
    ["no asOfDate", "/api/dashboard", {}],
    ["asOfDate not a date", "/api/dashboard", { asOfDate: "today" }],
    ["no option / stock split", "/api/pnl-summary", { startDate: "2026-12-01", endDate: "2026-12-03", closedCount: 0, realizedPnlTotal: "0.00" }],
    ["another date range than requested", "/api/pnl-summary", { startDate: null, endDate: null, ...EMPTY }],
    ["snapshot group missing", "/api/positions/unrealized-summary", { ...unrealized("2", "2026-12-03"), total: null }],
  ])("an unexpected backend response is a failure: %s", async (_name, path, body) => {
    const { result } = await run({ override: (r) => (r.path === path ? json(200, body) : undefined) });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("结构不符合约定");
  });

  it.each(["dividends", "interest"])("a P&L summary without %s (older backend) is a failure, not 0.00", async (field) => {
    const { result } = await run({
      override: (r) =>
        r.path === "/api/pnl-summary"
          ? json(200, { startDate: r.url.searchParams.get("startDate"), endDate: "2026-12-03", ...EMPTY, [field]: undefined })
          : undefined,
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("结构不符合约定");
  });

  it("backend not running: the Chinese hint (Q286) without a stack; works once the backend is up", async () => {
    let up = false;
    const { fetch } = backend({
      override: () => {
        if (!up) throw new TypeError("fetch failed");
        return undefined;
      },
    });
    const client = await connect({ apiUrl: LOCAL, fetch });
    const down = await call(client, "get_period_pnl");
    expect(down.isError).toBe(true);
    expect(text(down)).toBe("Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd");
    up = true;
    expect((await call(client, "get_period_pnl")).isError).toBeFalsy();
  });
});
