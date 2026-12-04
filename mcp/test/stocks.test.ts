import { describe, expect, it } from "vitest";
import { decimalKey } from "../src/stocks.js";
import { backendError, call, connect, emptyTradePage, fakeFetch, json, parsed, text, type RecordedRequest } from "./helpers.js";

// 场景 S（FEAT-055）：账户 2 小账户；QRTV 为虚构标的
const LOCAL = "http://localhost:8080";

const TRANSFER_ARGS = { accountId: 2, symbol: "QRTV", shares: 300, amount: "4314.00", tradeDate: "2026-11-05" };
const BUY_ARGS = { accountId: 2, symbol: "QRTV", shares: 200, amount: "1500.65", tradedAtLocal: "2026-11-10T10:00" };
const SELL_LOT_ARGS = {
  accountId: 2,
  symbol: "QRTV",
  selectedLots: [{ tradeId: 2, shares: 100 }],
  amount: "900.35",
  tradedAtLocal: "2026-11-20T10:00",
};

const WRITE_CALLS = [
  ["record_stock_buy", BUY_ARGS],
  ["record_stock_sell", SELL_LOT_ARGS],
  ["record_stock_transfer_in", TRANSFER_ARGS],
] as const;

function record(overrides: Record<string, unknown> = {}) {
  return {
    accountId: 2,
    accountName: "小账户",
    id: 2,
    type: "BUY",
    symbol: "QRTV",
    shares: 200,
    amount: "1500.65",
    cashChange: "-1500.65",
    pricePerShare: "7.5033",
    tradedAt: "2026-11-10T15:00:00Z",
    tradedAtLocal: "2026-11-10T10:00:00",
    tradeDate: null,
    note: null,
    soldCost: null,
    realizedPnl: null,
    lotMode: null,
    soldLots: null,
    ...overrides,
  };
}

const T1 = record({
  id: 1,
  type: "TRANSFER_IN",
  shares: 300,
  amount: "4314.00",
  cashChange: "0.00",
  pricePerShare: "14.3800",
  tradedAtLocal: "2026-11-05T00:00:00",
  tradeDate: "2026-11-05",
});
const B1 = record();
const S1 = record({
  id: 3,
  type: "SELL",
  shares: 100,
  amount: "900.35",
  cashChange: "900.35",
  tradedAtLocal: "2026-11-20T10:00:00",
  lotMode: "SPECIFIED",
  soldCost: "750.33",
  realizedPnl: "150.02",
  soldLots: [{ tradeId: 2, type: "BUY", shares: 100, cost: "750.33" }],
});

function page(items: unknown[], pageNo = 1, totalPages = 1) {
  return json(200, { items, page: pageNo, size: 100, totalItems: items.length, totalPages });
}

function writes(requests: RecordedRequest[]) {
  return requests.filter((r) => r.method === "POST");
}

/** 列表返回 existing，写入返回 201 */
async function withExisting(existing: unknown[]) {
  const { fetch, requests } = fakeFetch((req) => (req.method === "GET" ? page(existing) : json(201, record({ id: 99 }))));
  return { client: await connect({ apiUrl: LOCAL, fetch }), requests };
}

describe("tools/list (acceptance 8)", () => {
  async function tools() {
    const { fetch } = fakeFetch(() => json(200, []));
    const client = await connect({ apiUrl: LOCAL, fetch });
    return Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t]));
  }

  it("each tool has only its own parameters", async () => {
    const byName = await tools();
    const params = (name: string) => Object.keys(byName[name]!.inputSchema.properties ?? {}).sort();
    const required = (name: string) => [...(byName[name]!.inputSchema.required ?? [])].sort();

    expect(params("list_stock_positions")).toEqual(["accountId", "symbol"]);
    expect(required("list_stock_positions")).toEqual(["accountId"]);
    expect(params("record_stock_buy")).toEqual(
      ["accountId", "allowDuplicate", "amount", "note", "shares", "symbol", "tradedAtLocal"],
    );
    expect(required("record_stock_buy")).toEqual(["accountId", "amount", "shares", "symbol", "tradedAtLocal"]);
    expect(params("record_stock_sell")).toEqual(
      ["accountId", "allowDuplicate", "amount", "note", "selectedLots", "shares", "symbol", "tradedAtLocal"],
    );
    expect(required("record_stock_sell")).toEqual(["accountId", "amount", "symbol", "tradedAtLocal"]);
    expect(params("record_stock_transfer_in")).toEqual(
      ["accountId", "allowDuplicate", "amount", "note", "shares", "symbol", "tradeDate"],
    );
    expect(required("record_stock_transfer_in")).toEqual(["accountId", "amount", "shares", "symbol", "tradeDate"]);
  });

  it.each(["record_stock_buy", "record_stock_sell", "record_stock_transfer_in"])(
    "%s: the description carries every rule 5 point shared by the write tools",
    async (name) => {
      const description = (await tools())[name]!.description ?? "";
      for (const phrase of [
        // 被指派 / 行权
        "put 被指派、call 行权得到的股票",
        "call 被指派、put 行权交出的股票",
        "自动生成",
        "重复计算",
        "record_option_assignment（被指派）",
        "record_option_exercise（行权）",
        "期权本身发生在开始使用 Option Manager 之前",
        "仍持有的股票用转入",
        // 先查持仓
        "录入前先调 list_stock_positions",
        "ASSIGN_BUY = 被指派得到",
        "EXERCISE_BUY = 行权得到",
        // 金额是总额
        "金额是总额，不是每股价格",
        "填正数",
        '买 200 股、每股 7.50、手续费 0.65 → "1500.65"，不是 "7.50"',
        "用户只给每股价格时，先算出总额并向用户确认",
        // 其它
        "不下任何真实订单",
        "美东",
        "list_accounts",
        "复述",
        "DUPLICATE_SUSPECTED",
        "allowDuplicate: true",
      ]) {
        expect(description).toContain(phrase);
      }
    },
  );

  it("buy / transfer-in explain which to use; each tool defines its own amount; sell explains lots", async () => {
    const byName = await tools();
    for (const name of ["record_stock_buy", "record_stock_transfer_in"]) {
      expect(byName[name]!.description).toContain("用本账户的现金买的，会扣现金");
      expect(byName[name]!.description).toContain("之前就持有的股票（期初持仓），不动现金");
      expect(byName[name]!.description).toContain("分不清时先问用户，不要猜");
    }
    expect(byName["record_stock_buy"]!.description).toContain("实付总额（含手续费）");
    expect(byName["record_stock_sell"]!.description).toContain("实收总额（已扣手续费）");
    expect(byName["record_stock_transfer_in"]!.description).toContain("总成本（含手续费）");
    expect(byName["record_stock_sell"]!.description).toContain("先用 list_stock_positions 查 lots[].tradeId");
    expect(byName["list_stock_positions"]!.description).toContain("不下任何真实订单");
  });
});

describe("list_stock_positions (acceptance 3)", () => {
  const lot = (overrides: Record<string, unknown>) => ({
    tradedAt: "2026-11-05T05:00:00Z",
    note: null,
    marketValue: "1.00",
    unrealizedPnl: "1.00",
    unrealizedPnlPercent: "1.00",
    unrealizedStatus: "OK",
    unrealizedLabel: null,
    ...overrides,
  });
  const t1Lot = {
    tradeId: 1,
    type: "TRANSFER_IN",
    tradedAtLocal: "2026-11-05T00:00:00",
    tradeDate: "2026-11-05",
    originalShares: 300,
    remainingShares: 300,
    originalCost: "4314.00",
    remainingCost: "4314.00",
    note: null,
  };
  const b1Lot = {
    tradeId: 2,
    type: "BUY",
    tradedAtLocal: "2026-11-10T10:00:00",
    tradeDate: null,
    originalShares: 200,
    remainingShares: 200,
    originalCost: "1500.65",
    remainingCost: "1500.65",
    note: "备注",
  };
  const summary = {
    symbol: "QRTV",
    shares: 500,
    coveredShares: 0,
    availableShares: 500,
    totalCost: "5814.65",
    averageCost: "11.6293",
  };
  const response = {
    positionCount: 2,
    positions: [
      { symbol: "IXQZ", shares: 1, coveredShares: 0, availableShares: 1, totalCost: "1.00", averageCost: "1.0000", lots: [] },
      {
        accountId: 2,
        accountName: "小账户",
        ...summary,
        quote: { price: "12.00" },
        marketValue: "6000.00",
        unrealizedPnl: "185.35",
        lotCount: 2,
        lots: [lot(t1Lot), lot(b1Lot)],
      },
    ],
  };

  it("filters by symbol case-insensitively and returns exactly the agreed fields, lots in backend order", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, response));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_stock_positions", { accountId: 2, symbol: " qrtv " });
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual([{ ...summary, lots: [t1Lot, b1Lot] }]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("GET");
    expect(requests[0]!.url.toString()).toBe("http://localhost:8080/api/stock-positions");
    expect(requests[0]!.headers["x-account-id"]).toBe("2");
  });

  it("without symbol returns all positions; no positions is an empty array", async () => {
    const { fetch } = fakeFetch((req) =>
      json(200, req.headers["x-account-id"] === "1" ? { positionCount: 0, positions: [] } : response),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    expect(parsed(await call(client, "list_stock_positions", { accountId: 2 }))).toHaveLength(2);
    const empty = await call(client, "list_stock_positions", { accountId: 1 });
    expect(empty.isError).toBeFalsy();
    expect(parsed(empty)).toEqual([]);
  });

  it("passes a backend 404 through", async () => {
    const { fetch } = fakeFetch((req) => backendError(404, "ACCOUNT_NOT_FOUND", "Account 99 not found", req.path));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_stock_positions", { accountId: 99 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 404, code: "ACCOUNT_NOT_FOUND" });
  });
});

describe("request construction (acceptance 1, 2, 4, 5)", () => {
  async function run(tool: string, args: Record<string, unknown>, created: unknown) {
    const { fetch, requests } = fakeFetch((req) => (req.method === "GET" ? emptyTradePage() : json(201, created)));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, tool, args);
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual(created);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /api/stock-trades", "POST /api/stock-trades"]);
    for (const r of requests) expect(r.headers["x-account-id"]).toBe("2");
    return { query: Object.fromEntries(requests[0]!.url.searchParams), body: requests[1]!.body };
  }

  it("1: transfer-in sends tradeDate and looks for duplicates without a date range", async () => {
    const { query, body } = await run("record_stock_transfer_in", { ...TRANSFER_ARGS, note: "期初" }, T1);
    expect(query).toEqual({ symbol: "QRTV", type: "TRANSFER_IN", page: "1", size: "100" });
    expect(body).toEqual({
      type: "TRANSFER_IN",
      symbol: "QRTV",
      shares: 300,
      amount: "4314.00",
      tradeDate: "2026-11-05",
      note: "期初",
    });
  });

  it("2: buy sends the total amount string unchanged", async () => {
    const { query, body } = await run("record_stock_buy", BUY_ARGS, B1);
    expect(query).toEqual({
      symbol: "QRTV",
      type: "BUY",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
      page: "1",
      size: "100",
    });
    expect(body).toEqual({
      type: "BUY",
      symbol: "QRTV",
      shares: 200,
      amount: "1500.65",
      tradedAtLocal: "2026-11-10T10:00",
    });
  });

  it("4: sell with selectedLots sends the lots and no shares", async () => {
    const { query, body } = await run("record_stock_sell", SELL_LOT_ARGS, S1);
    expect(query).toMatchObject({ type: "SELL", startDate: "2026-11-20", endDate: "2026-11-20" });
    expect(body).toEqual({
      type: "SELL",
      symbol: "QRTV",
      selectedLots: [{ tradeId: 2, shares: 100 }],
      amount: "900.35",
      tradedAtLocal: "2026-11-20T10:00",
    });
  });

  it("5: FIFO sell sends shares and no selectedLots", async () => {
    const { selectedLots: _omit, ...rest } = SELL_LOT_ARGS;
    const { body } = await run("record_stock_sell", { ...rest, shares: 100 }, S1);
    expect(body).toEqual({
      type: "SELL",
      symbol: "QRTV",
      shares: 100,
      amount: "900.35",
      tradedAtLocal: "2026-11-20T10:00",
    });
  });

  it("shares and selectedLots together are both sent (the backend checks the sum)", async () => {
    const { body } = await run("record_stock_sell", { ...SELL_LOT_ARGS, shares: 300 }, S1);
    expect(body).toMatchObject({ shares: 300, selectedLots: [{ tradeId: 2, shares: 100 }] });
  });
});

describe("backend rejections (acceptance 6, edge cases)", () => {
  const { selectedLots: _lots, ...sellWithoutLots } = SELL_LOT_ARGS;

  it.each([
    [
      "record_stock_sell",
      { ...SELL_LOT_ARGS, selectedLots: [{ tradeId: 2, shares: 101 }] },
      422,
      "STOCK_LOTS_INVALID",
      "所选批次（买入 2026-11-10 10:00）只剩 100 股，不能扣 101 股",
      [],
    ],
    [
      "record_stock_sell",
      { ...sellWithoutLots, shares: 401 },
      422,
      "SHARES_INSUFFICIENT",
      "持股不足：2026-11-23 10:00 卖出 QRTV 401 股，当时持有 400 股",
      [],
    ],
    [
      "record_stock_sell",
      { ...sellWithoutLots, shares: 400 },
      422,
      "COVERAGE_INSUFFICIENT",
      "卖出 400 股超过可用股数 300 股（持有 600 股，其中 300 股被 call 覆盖），请先平掉对应的 call",
      [],
    ],
    [
      "record_stock_buy",
      { ...BUY_ARGS, accountId: 1 },
      422,
      "CASH_INSUFFICIENT",
      "可用现金不足：需要 750.00；2026-11-10 10:00 时可用现金将变为 −750.00",
      [],
    ],
    [
      "record_stock_buy",
      { ...BUY_ARGS, shares: 0 },
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      [{ field: "shares", message: "股数必须是正整数" }],
    ],
    // MCP 不做业务校验：既没有 shares 也没有 selectedLots、空数组都交给后端
    [
      "record_stock_sell",
      sellWithoutLots,
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      [{ field: "shares", message: "股数不能为空" }],
    ],
    [
      "record_stock_sell",
      { ...SELL_LOT_ARGS, selectedLots: [] },
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      [{ field: "selectedLots", message: "请至少选择一个批次" }],
    ],
  ])("%s %j -> %i %s verbatim", async (tool, args, status, code, message, details) => {
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET" ? emptyTradePage() : backendError(status, code, message, req.path, details),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toEqual({
      httpStatus: status,
      code,
      message,
      status,
      path: "/api/stock-trades",
      timestamp: "2026-11-27T15:00:00Z",
      details,
    });
    expect(writes(requests)).toHaveLength(1);
  });

  it("when the backend rejects the duplicate query, the write is still sent and its own error returned", async () => {
    const { fetch, requests } = fakeFetch((req) =>
      backendError(400, "VALIDATION_ERROR", req.method === "GET" ? "from list" : "from write", req.path),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_stock_buy", { ...BUY_ARGS, symbol: "QR-TV" });
    expect(parsed(result)).toMatchObject({ message: "from write" });
    expect(writes(requests)).toHaveLength(1);
  });

  it.each(["", "10:00 2026-11-10"])("an unparsable time %j goes straight to the backend", async (tradedAtLocal) => {
    const { client, requests } = await withExisting([B1]);
    await call(client, "record_stock_buy", { ...BUY_ARGS, tradedAtLocal });
    expect(requests.map((r) => r.method)).toEqual(["POST"]);
  });
});

describe("duplicate protection (Q304, acceptance 7)", () => {
  it.each([
    ["record_stock_buy", BUY_ARGS, B1, "交易 id 2：2026-11-10T10:00:00 买入 200 股 QRTV，金额 1500.65"],
    ["record_stock_sell", SELL_LOT_ARGS, S1, "交易 id 3：2026-11-20T10:00:00 卖出 100 股 QRTV，金额 900.35"],
    [
      "record_stock_transfer_in",
      { ...TRANSFER_ARGS, tradeDate: "2026-11-04" },
      T1,
      "交易 id 1：2026-11-05 转入 300 股 QRTV，金额 4314.00",
    ],
  ])("%s: a repeat is refused with the existing id; allowDuplicate skips the check", async (tool, args, existing, summary) => {
    const { client, requests } = await withExisting([existing]);
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    const body = parsed(result) as Record<string, unknown>;
    expect(body).toMatchObject({
      code: "DUPLICATE_SUSPECTED",
      existingTradeIds: [existing.id],
      existingTrades: [existing],
    });
    expect(body["message"]).toContain(summary);
    expect(body["message"]).toContain("allowDuplicate: true");
    expect(writes(requests)).toHaveLength(0);

    requests.length = 0;
    const allowed = await call(client, tool, { ...args, allowDuplicate: true });
    expect(allowed.isError).toBeFalsy();
    expect(requests.map((r) => r.method)).toEqual(["POST"]);
    expect(requests[0]!.body).not.toHaveProperty("allowDuplicate");
  });

  it.each([
    ["seconds given", { tradedAtLocal: "2026-11-10T10:00:00" }],
    ["different seconds, same minute", { tradedAtLocal: "2026-11-10T10:00:59" }],
    ["amount without trailing zero", { amount: "1500.650" }],
    ["amount with leading zero", { amount: "01500.65" }],
    ["amount in exponent form", { amount: "1.50065E3" }],
    ["lower-case symbol with spaces", { symbol: " qrtv " }],
  ])("buy still matches: %s", async (_label, change) => {
    const { client, requests } = await withExisting([B1]);
    const result = await call(client, "record_stock_buy", { ...BUY_ARGS, ...change });
    expect(parsed(result)).toMatchObject({ code: "DUPLICATE_SUSPECTED", existingTradeIds: [2] });
    expect(writes(requests)).toHaveLength(0);
  });

  it("matches an existing record that itself has seconds", async () => {
    const { client } = await withExisting([record({ tradedAtLocal: "2026-11-10T10:00:42" })]);
    expect(parsed(await call(client, "record_stock_buy", BUY_ARGS))).toMatchObject({ code: "DUPLICATE_SUSPECTED" });
  });

  it.each([
    ["another minute", { tradedAtLocal: "2026-11-10T10:01" }],
    ["another share count", { shares: 201 }],
    ["another amount", { amount: "1500.66" }],
    ["amount shifted by a power of ten", { amount: "15006.5" }],
  ])("buy is recorded: %s", async (_label, change) => {
    const { client, requests } = await withExisting([B1]);
    expect((await call(client, "record_stock_buy", { ...BUY_ARGS, ...change })).isError).toBeFalsy();
    expect(writes(requests)).toHaveLength(1);
  });

  it("amounts are not compared as floating point", async () => {
    const { client, requests } = await withExisting([record({ amount: "9007199254740993.00" })]);
    const result = await call(client, "record_stock_buy", { ...BUY_ARGS, amount: "9007199254740992.00" });
    expect(result.isError).toBeFalsy();
    expect(writes(requests)).toHaveLength(1);
  });

  it("a transfer-in with the same shares but another total cost is recorded", async () => {
    const { client, requests } = await withExisting([T1]);
    await call(client, "record_stock_transfer_in", { ...TRANSFER_ARGS, amount: "4314.01" });
    expect(writes(requests)).toHaveLength(1);
  });

  it("only the same type counts: a generated ASSIGN_BUY does not block a buy (Q305)", async () => {
    const { client, requests } = await withExisting([record({ type: "ASSIGN_BUY" })]);
    await call(client, "record_stock_buy", BUY_ARGS);
    expect(writes(requests)).toHaveLength(1);
  });

  it("sell: the chosen lots are ignored, shares omitted = sum of the lots", async () => {
    const { client, requests } = await withExisting([S1]);
    for (const change of [
      { selectedLots: [{ tradeId: 1, shares: 60 }, { tradeId: 2, shares: 40 }] },
      { selectedLots: undefined, shares: 100 },
    ]) {
      const result = await call(client, "record_stock_sell", { ...SELL_LOT_ARGS, ...change });
      expect(parsed(result)).toMatchObject({ code: "DUPLICATE_SUSPECTED", existingTradeIds: [3] });
    }
    expect(writes(requests)).toHaveLength(0);

    await call(client, "record_stock_sell", { ...SELL_LOT_ARGS, selectedLots: [{ tradeId: 2, shares: 99 }] });
    expect(writes(requests)).toHaveLength(1);
  });

  it("looks through every page, however many, and reports all matches", async () => {
    const pages = 25;
    const { fetch, requests } = fakeFetch((req) => {
      if (req.method !== "GET") return json(201, T1);
      const no = Number(req.url.searchParams.get("page"));
      const other = record({ ...T1, id: 1000 + no, shares: 1 });
      return page(no === 3 ? [other, { ...T1, id: 7 }] : no === pages ? [other, T1] : [other], no, pages);
    });
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_stock_transfer_in", TRANSFER_ARGS);
    expect(parsed(result)).toMatchObject({ code: "DUPLICATE_SUSPECTED", existingTradeIds: [7, 1] });
    expect(requests.map((r) => r.url.searchParams.get("page"))).toEqual(
      Array.from({ length: pages }, (_, i) => String(i + 1)),
    );
  });

  it("does not write when the check could not be completed (connection lost or 500 on a later page)", async () => {
    for (const fail of [
      () => {
        throw new TypeError("fetch failed");
      },
      () => backendError(500, "INTERNAL_ERROR", "Internal server error", "/api/stock-trades"),
      () => json(200, { unexpected: true }),
    ]) {
      const { fetch, requests } = fakeFetch((req) =>
        req.url.searchParams.get("page") === "2" ? fail() : req.method === "GET" ? page([S1], 1, 2) : json(201, B1),
      );
      const client = await connect({ apiUrl: LOCAL, fetch });
      expect((await call(client, "record_stock_buy", BUY_ARGS)).isError).toBe(true);
      expect(requests.map((r) => r.method)).toEqual(["GET", "GET"]);
    }
  });
});

describe("decimalKey", () => {
  it.each([
    ["1500.65", "1500.650"],
    ["1500", "1500.00"],
    ["0.65", ".65"],
    ["+1500.65", "1.50065e+3"],
    ["100", "1E2"],
    ["0", "0.00"],
  ])("%s equals %s", (a, b) => {
    expect(decimalKey(a)).not.toBeNull();
    expect(decimalKey(a)).toBe(decimalKey(b));
  });

  it.each(["", ".", "-1", "1,500.65", "$5", "abc"])("%j is left to the backend", (value) => {
    expect(decimalKey(value)).toBeNull();
  });
});

describe("backend not running (acceptance 9)", () => {
  it("every new tool returns the Q286 message and works once the backend is up, without reconnecting", async () => {
    let up = false;
    const { fetch } = fakeFetch((req) => {
      if (!up) throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
      if (req.path === "/api/stock-positions") return json(200, { positionCount: 0, positions: [] });
      return req.method === "GET" ? emptyTradePage() : json(201, B1);
    });
    const client = await connect({ apiUrl: undefined, fetch });
    const calls = [["list_stock_positions", { accountId: 2 }], ...WRITE_CALLS] as const;
    for (const [name, args] of calls) {
      const result = await call(client, name, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe("Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd");
    }
    up = true;
    for (const [name, args] of calls) expect((await call(client, name, args)).isError).toBeFalsy();
  });

  it("refuses a non-local address without sending a request (Q292)", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, {}));
    const client = await connect({ apiUrl: "https://example.com", fetch });
    for (const [name, args] of WRITE_CALLS) expect(text(await call(client, name, args))).toContain("OPTIONMGR_API_URL");
    expect(requests).toHaveLength(0);
  });
});

describe("input schema (acceptance 8)", () => {
  async function rejected(tool: string, args: Record<string, unknown>) {
    const { fetch, requests } = fakeFetch(() => json(201, B1));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
    return text(result);
  }

  it.each(WRITE_CALLS)("%s rejects a numeric amount and accountId ALL", async (tool, args) => {
    expect(await rejected(tool, { ...args, amount: 1500.65 })).toContain("金额请用字符串");
    expect(await rejected(tool, { ...args, accountId: "ALL" })).toContain("accountId");
  });

  it("rejects parameters the tool does not have instead of ignoring them", async () => {
    // 否则会静默变成 FIFO 卖出
    expect(await rejected("record_stock_sell", { ...SELL_LOT_ARGS, shares: 100, selectedLots: undefined, lotTradeIds: [2] })).toContain(
      "本工具没有这些参数：lotTradeIds",
    );
    expect(await rejected("record_stock_transfer_in", { ...TRANSFER_ARGS, tradedAtLocal: "2026-11-05T10:00" })).toContain("tradedAtLocal");
    expect(await rejected("record_stock_buy", { ...BUY_ARGS, tradeDate: "2026-11-10" })).toContain("tradeDate");
  });

  it("rejects malformed selectedLots, fractional shares and a missing time / date", async () => {
    expect(await rejected("record_stock_sell", { ...SELL_LOT_ARGS, selectedLots: [2] })).toContain("selectedLots");
    expect(await rejected("record_stock_sell", { ...SELL_LOT_ARGS, selectedLots: [{ tradeId: 2 }] })).toContain("shares 请用整数");
    expect(await rejected("record_stock_buy", { ...BUY_ARGS, shares: 1.5 })).toContain("shares 请用整数");
    expect(await rejected("record_stock_buy", { ...BUY_ARGS, tradedAtLocal: undefined })).toContain("tradedAtLocal");
    expect(await rejected("record_stock_transfer_in", { ...TRANSFER_ARGS, tradeDate: undefined })).toContain("tradeDate");
  });
});
