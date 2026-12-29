import { describe, expect, it } from "vitest";
import {
  backendError,
  call,
  connect,
  emptyTradePage,
  fakeFetch,
  json,
  parsed,
  text,
  type RecordedRequest,
} from "./helpers.js";

// 场景 M（FEAT-053）：账户 1 默认账户、账户 2 小账户；IXQZ 为虚构标的
const ACCOUNTS = [
  { id: 1, name: "默认账户", brokerNote: null, createdAt: "2026-11-12T15:00:00Z" },
  { id: 2, name: "小账户", brokerNote: null, createdAt: "2026-11-12T15:05:00Z" },
];

const OPEN_ARGS = {
  accountId: 2,
  symbol: "IXQZ",
  expirationDate: "2026-12-18",
  strike: "50",
  optionType: "PUT",
  action: "STO",
  contracts: 1,
  netAmount: "120.35",
  tradedAtLocal: "2026-11-20T10:30",
};

function tradeA(overrides: Record<string, unknown> = {}) {
  return {
    accountId: 2,
    accountName: "小账户",
    id: 2,
    symbol: "IXQZ",
    expirationDate: "2026-12-18",
    strike: "50",
    optionType: "PUT",
    action: "STO",
    contracts: 1,
    multiplier: 100,
    netAmount: "120.35",
    tradedAt: "2026-11-20T15:30:00Z",
    tradedAtLocal: "2026-11-20T10:30:00",
    cashChange: "120.35",
    frozenChange: "5000.00",
    contractLabel: "IXQZ 2026-12-18 50 P",
    note: null,
    ledgerEntryId: 2,
    createdAt: "2026-11-27T15:00:00Z",
    coveredLots: null,
    realizedPnl: null,
    hasAuditLog: false,
    ...overrides,
  };
}

const LOCAL = "http://localhost:8080";

function writes(requests: RecordedRequest[]) {
  return requests.filter((r) => r.method === "POST");
}

describe("tools/list", () => {
  it("registers exactly the 26 tools (alerts, roll chains, performance: accountQueries.test.ts, records, ledger, P&L by symbol: recordQueries.test.ts, cash income: cashIncome.test.ts, 4 split tools: splits.test.ts, 3 option event tools: optionEvents.test.ts, 4 stock tools: stocks.test.ts, 2 quote tools: quotes.test.ts, period P&L: periodPnl.test.ts) with descriptions saying record-only, US Eastern time, confirm first", async () => {
    const { fetch } = fakeFetch(() => json(200, []));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "get_account_performance",
        "get_cash_ledger",
        "get_expiration_alerts",
        "get_period_pnl",
        "get_pnl_by_symbol",
        "get_unrealized_pnl",
        "list_accounts",
        "list_closed_trades",
        "list_option_positions",
        "list_roll_chains",
        "list_stock_positions",
        "list_trades",
        "preview_stock_split",
        "record_cash_income",
        "record_fractional_cash",
        "record_stock_split",
        "set_adjusted_option_cash",
        "record_option_assignment",
        "record_option_close",
        "record_option_exercise",
        "record_option_expiration",
        "record_option_open",
        "record_stock_buy",
        "record_stock_sell",
        "record_stock_transfer_in",
        "refresh_quotes",
      ].sort(),
    );
    for (const tool of tools) {
      expect(tool.description).toContain("不下任何真实订单");
    }
    for (const name of ["record_option_open", "record_option_close"]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.description).toContain("美东");
      expect(tool.description).toContain("复述");
      expect(tool.description).toContain("含手续费");
      expect(tool.description).toContain("list_accounts");
    }
    expect(tools.find((t) => t.name === "record_option_close")!.description).toContain("list_option_positions");
    const open = tools.find((t) => t.name === "record_option_open")!;
    expect(open.inputSchema.required?.sort()).toEqual(
      ["accountId", "symbol", "expirationDate", "strike", "optionType", "action", "contracts", "netAmount", "tradedAtLocal"].sort(),
    );
    const close = tools.find((t) => t.name === "record_option_close")!;
    expect(close.inputSchema.required?.sort()).toEqual(
      ["accountId", "symbol", "expirationDate", "strike", "optionType", "action", "netAmount", "tradedAtLocal"].sort(),
    );
  });
});

describe("list_accounts (acceptance 1)", () => {
  it("returns id and name only, in backend order, without X-Account-Id", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, ACCOUNTS));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_accounts");
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual([
      { id: 1, name: "默认账户" },
      { id: 2, name: "小账户" },
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("GET");
    expect(requests[0]!.url.toString()).toBe("http://localhost:8080/api/accounts");
    expect(requests[0]!.headers["x-account-id"]).toBeUndefined();
  });
});

describe("list_option_positions (acceptance 3)", () => {
  const positionsResponse = {
    asOfDate: "2026-11-24",
    positionCount: 2,
    frozenTotal: "10000.00",
    positions: [
      {
        symbol: "IXQZ",
        expirationDate: "2026-12-18",
        strike: "50",
        optionType: "PUT",
        contractLabel: "IXQZ 2026-12-18 50 P",
        direction: "SHORT",
        contracts: 2,
        multiplier: 100,
        openingNetTotal: "215.70",
        averageNetPerContract: "107.85",
        frozenCash: "10000.00",
        dte: 24,
        expirationStatus: "ACTIVE",
        daysPastExpiration: 0,
        remainingTradingDays: 17,
        closeAction: "BTC",
        allowedCloseContracts: [1, 2],
        closable: true,
        underlyingQuote: { price: "51.00" },
        optionQuote: { mark: "1.10" },
        greeks: { status: "OK" },
        marketValue: "-220.00",
        unrealizedPnl: "-4.30",
        lotCount: 2,
        lots: [
          {
            tradeId: 2,
            action: "STO",
            tradedAt: "2026-11-20T15:30:00Z",
            tradedAtLocal: "2026-11-20T10:30:00",
            originalContracts: 1,
            remainingContracts: 1,
            originalNetAmount: "120.35",
            remainingNetAmount: "120.35",
            originalFrozen: "5000.00",
            remainingFrozen: "5000.00",
            note: null,
            closeDefault: true,
            marketValue: "-110.00",
            unrealizedPnl: "10.35",
          },
          {
            tradeId: 3,
            action: "STO",
            tradedAt: "2026-11-23T16:00:00Z",
            tradedAtLocal: "2026-11-23T11:00:00",
            originalContracts: 1,
            remainingContracts: 1,
            originalNetAmount: "95.35",
            remainingNetAmount: "95.35",
            originalFrozen: "5000.00",
            remainingFrozen: "5000.00",
            note: null,
            closeDefault: false,
            marketValue: "-110.00",
            unrealizedPnl: "-14.65",
          },
        ],
      },
      {
        symbol: "QQZX",
        expirationDate: "2026-12-18",
        strike: "10",
        optionType: "CALL",
        contractLabel: "QQZX 2026-12-18 10 C",
        direction: "LONG",
        contracts: 1,
        multiplier: 100,
        closeAction: "STC",
        lots: [],
      },
    ],
  };

  it("filters by symbol case-insensitively and returns contract, direction, closeAction and lots without quotes/greeks/unrealized", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, positionsResponse));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_option_positions", { accountId: 2, symbol: "ixqz" });
    expect(result.isError).toBeFalsy();
    const positions = parsed(result) as Record<string, unknown>[];
    expect(positions).toHaveLength(1);
    const p = positions[0]!;
    expect(p).toMatchObject({
      symbol: "IXQZ",
      expirationDate: "2026-12-18",
      strike: "50",
      optionType: "PUT",
      contractLabel: "IXQZ 2026-12-18 50 P",
      multiplier: 100,
      direction: "SHORT",
      contracts: 2,
      closeAction: "BTC",
      expirationStatus: "ACTIVE",
    });
    for (const absent of ["underlyingQuote", "optionQuote", "greeks", "marketValue", "unrealizedPnl"]) {
      expect(p).not.toHaveProperty(absent);
    }
    expect(p["lots"]).toEqual([
      {
        tradeId: 2,
        action: "STO",
        tradedAtLocal: "2026-11-20T10:30:00",
        remainingContracts: 1,
        remainingNetAmount: "120.35",
        remainingFrozen: "5000.00",
        closeDefault: true,
        note: null,
      },
      {
        tradeId: 3,
        action: "STO",
        tradedAtLocal: "2026-11-23T11:00:00",
        remainingContracts: 1,
        remainingNetAmount: "95.35",
        remainingFrozen: "5000.00",
        closeDefault: false,
        note: null,
      },
    ]);
    expect(requests[0]!.url.toString()).toBe("http://localhost:8080/api/option-positions");
    expect(requests[0]!.headers["x-account-id"]).toBe("2");
  });

  it("without symbol returns all positions", async () => {
    const { fetch } = fakeFetch(() => json(200, positionsResponse));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_option_positions", { accountId: 2 });
    expect((parsed(result) as unknown[]).length).toBe(2);
  });

  it("returns an empty array (not an error) when the account has no positions", async () => {
    const { fetch } = fakeFetch(() =>
      json(200, { asOfDate: "2026-11-24", positionCount: 0, frozenTotal: "0.00", positions: [] }),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_option_positions", { accountId: 1 });
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual([]);
  });

  it("passes backend 404 ACCOUNT_NOT_FOUND through", async () => {
    const { fetch } = fakeFetch(() =>
      backendError(404, "ACCOUNT_NOT_FOUND", "Account 99 not found", "/api/option-positions"),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_option_positions", { accountId: 99 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 404, code: "ACCOUNT_NOT_FOUND", message: "Account 99 not found" });
  });
});

describe("record_option_open (acceptance 2, 7)", () => {
  it("checks duplicates via the trade list, then POSTs the body unchanged and returns the full backend JSON", async () => {
    const created = tradeA();
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET" ? emptyTradePage() : json(201, created),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, note: "第一笔" });

    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual(created);

    expect(requests).toHaveLength(2);
    const [list, post] = requests;
    expect(list!.path).toBe("/api/option-trades");
    expect(list!.headers["x-account-id"]).toBe("2");
    expect(Object.fromEntries(list!.url.searchParams)).toEqual({
      symbol: "IXQZ",
      expirationDate: "2026-12-18",
      strike: "50",
      optionType: "PUT",
      action: "STO",
      startDate: "2026-11-20",
      endDate: "2026-11-20",
      page: "1",
      size: "100",
    });
    expect(post!.method).toBe("POST");
    expect(post!.path).toBe("/api/option-trades");
    expect(post!.headers["x-account-id"]).toBe("2");
    expect(post!.headers["content-type"]).toBe("application/json");
    expect(post!.body).toEqual({
      symbol: "IXQZ",
      expirationDate: "2026-12-18",
      strike: "50",
      optionType: "PUT",
      action: "STO",
      contracts: 1,
      netAmount: "120.35",
      tradedAtLocal: "2026-11-20T10:30",
      note: "第一笔",
    });
  });

  it("sends multiplier only when given", async () => {
    const { fetch, requests } = fakeFetch((req) => (req.method === "GET" ? emptyTradePage() : json(201, tradeA())));
    const client = await connect({ apiUrl: LOCAL, fetch });
    await call(client, "record_option_open", { ...OPEN_ARGS, multiplier: 10 });
    expect(writes(requests)[0]!.body).toMatchObject({ multiplier: 10 });
  });

  it("7(a) passes 422 CASH_INSUFFICIENT through verbatim", async () => {
    const message = "可用现金不足以担保卖出 put：需要 5,000.00，可用 0.00";
    const { fetch } = fakeFetch((req) =>
      req.method === "GET" ? emptyTradePage() : backendError(422, "CASH_INSUFFICIENT", message, "/api/option-trades"),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, accountId: 1 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toEqual({
      httpStatus: 422,
      code: "CASH_INSUFFICIENT",
      message,
      status: 422,
      path: "/api/option-trades",
      timestamp: "2026-11-27T15:00:00Z",
      details: [],
    });
  });

  it("7(b) contracts 0 reaches the backend and its 400 VALIDATION_ERROR details come back", async () => {
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET"
        ? emptyTradePage()
        : backendError(400, "VALIDATION_ERROR", "Request validation failed", "/api/option-trades", [
            { field: "contracts", message: "张数必须是正整数" },
          ]),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, contracts: 0 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({
      httpStatus: 400,
      code: "VALIDATION_ERROR",
      details: [{ field: "contracts", message: "张数必须是正整数" }],
    });
    expect(writes(requests)[0]!.body).toMatchObject({ contracts: 0 });
  });

  it("7(c) unknown account: list check fails with 404, the write is still sent and its 404 ACCOUNT_NOT_FOUND returned", async () => {
    const { fetch, requests } = fakeFetch((req) =>
      backendError(404, "ACCOUNT_NOT_FOUND", "Account 99 not found", req.path),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, accountId: 99 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({
      httpStatus: 404,
      code: "ACCOUNT_NOT_FOUND",
      path: "/api/option-trades",
    });
    expect(writes(requests)).toHaveLength(1);
  });

  it("a 400 from the duplicate-check list (bad strike) falls through to the write so the write's own error is returned", async () => {
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET"
        ? backendError(400, "BAD_REQUEST", "Invalid parameter value", req.path, [{ field: "strike", message: "行权价必须是数字" }])
        : backendError(400, "BAD_REQUEST", "Invalid request body", req.path, [{ field: "strike", message: "must be a number" }]),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, strike: "abc" });
    expect(writes(requests)).toHaveLength(1);
    expect(parsed(result)).toMatchObject({ httpStatus: 400, code: "BAD_REQUEST", details: [{ field: "strike", message: "must be a number" }] });
  });
});

describe("record_option_close (acceptance 4, 5, 6)", () => {
  const CLOSE_BASE = {
    accountId: 2,
    symbol: "IXQZ",
    expirationDate: "2026-12-18",
    strike: "50",
    optionType: "PUT",
    action: "BTC",
  };

  it("4: lot mode sends lotTradeIds without contracts and returns the backend JSON", async () => {
    const closeTrade = tradeA({
      id: 4,
      action: "BTC",
      netAmount: "40.65",
      cashChange: "-40.65",
      frozenChange: "-5000.00",
      tradedAtLocal: "2026-11-25T14:00:00",
      coveredLots: [
        { tradeId: 3, action: "STO", tradedAt: "2026-11-23T16:00:00Z", tradedAtLocal: "2026-11-23T11:00:00", contracts: 1, netAmount: "95.35", frozen: "5000.00" },
      ],
      realizedPnl: "54.70",
    });
    const { fetch, requests } = fakeFetch((req) => (req.method === "GET" ? emptyTradePage() : json(201, closeTrade)));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_close", {
      ...CLOSE_BASE,
      lotTradeIds: [3],
      netAmount: "40.65",
      tradedAtLocal: "2026-11-25T14:00",
    });
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual(closeTrade);
    const post = writes(requests)[0]!;
    expect(post.path).toBe("/api/option-trades/closes");
    expect(post.headers["x-account-id"]).toBe("2");
    expect(post.body).toEqual({
      symbol: "IXQZ",
      expirationDate: "2026-12-18",
      strike: "50",
      optionType: "PUT",
      action: "BTC",
      lotTradeIds: [3],
      netAmount: "40.65",
      tradedAtLocal: "2026-11-25T14:00",
    });
    const list = requests.find((r) => r.method === "GET")!;
    expect(list.url.searchParams.get("action")).toBe("BTC");
  });

  it("5: FIFO mode sends contracts without lotTradeIds", async () => {
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET" ? emptyTradePage() : json(201, tradeA({ id: 5, action: "BTC", realizedPnl: "89.70" })),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_close", {
      ...CLOSE_BASE,
      contracts: 1,
      netAmount: "30.65",
      tradedAtLocal: "2026-11-26T10:00",
    });
    expect(result.isError).toBeFalsy();
    expect(writes(requests)[0]!.body).toEqual({
      symbol: "IXQZ",
      expirationDate: "2026-12-18",
      strike: "50",
      optionType: "PUT",
      action: "BTC",
      contracts: 1,
      netAmount: "30.65",
      tradedAtLocal: "2026-11-26T10:00",
    });
  });

  it("6: passes 422 CLOSE_LOTS_INVALID through verbatim", async () => {
    const message = "所选批次（2026-11-23 11:00 STO 1 张）已被 2026-11-25 14:00 的 BTC 1 张平掉";
    const { fetch } = fakeFetch((req) =>
      req.method === "GET" ? emptyTradePage() : backendError(422, "CLOSE_LOTS_INVALID", message, "/api/option-trades/closes"),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_close", {
      ...CLOSE_BASE,
      lotTradeIds: [3],
      netAmount: "40.65",
      tradedAtLocal: "2026-11-27T10:00",
    });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 422, code: "CLOSE_LOTS_INVALID", message, details: [] });
    expect(text(result)).toContain(message);
  });

  it("FIFO mode without contracts is not blocked by the MCP; the backend's 400 comes back", async () => {
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET"
        ? emptyTradePage()
        : backendError(400, "VALIDATION_ERROR", "Request validation failed", req.path, [{ field: "contracts", message: "张数不能为空" }]),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_close", { ...CLOSE_BASE, netAmount: "30.65", tradedAtLocal: "2026-11-26T10:00" });
    expect(writes(requests)).toHaveLength(1);
    expect(parsed(result)).toMatchObject({ httpStatus: 400, details: [{ field: "contracts", message: "张数不能为空" }] });
  });
});

describe("duplicate protection (Q289, acceptance 9)", () => {
  it("rejects an identical open in the same minute, returns the existing id, and does not write", async () => {
    const existing = tradeA({ id: 2, netAmount: "120.35", tradedAtLocal: "2026-11-20T10:30:00" });
    const { fetch, requests } = fakeFetch(() =>
      json(200, { items: [existing], page: 1, size: 100, totalItems: 1, totalPages: 1 }),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", OPEN_ARGS);
    expect(result.isError).toBe(true);
    const body = parsed(result) as Record<string, unknown>;
    expect(body["code"]).toBe("DUPLICATE_SUSPECTED");
    expect(body["existingTradeIds"]).toEqual([2]);
    expect(String(body["message"])).toContain("交易 id 2");
    expect(String(body["message"])).toContain("allowDuplicate");
    expect(writes(requests)).toHaveLength(0);
  });

  it("allowDuplicate: true skips the check and records", async () => {
    const { fetch, requests } = fakeFetch(() => json(201, tradeA({ id: 7 })));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, allowDuplicate: true });
    expect(result.isError).toBeFalsy();
    expect(requests.map((r) => r.method)).toEqual(["POST"]);
    expect(writes(requests)[0]!.body).not.toHaveProperty("allowDuplicate");
  });

  it("matches net amounts numerically and times by minute (seconds ignored)", async () => {
    const existing = tradeA({ id: 2, netAmount: "120.30", tradedAtLocal: "2026-11-20T10:30:45" });
    const { fetch, requests } = fakeFetch(() => json(200, { items: [existing], page: 1, size: 100, totalItems: 1, totalPages: 1 }));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", { ...OPEN_ARGS, netAmount: "120.3", tradedAtLocal: "2026-11-20T10:30:00" });
    expect(result.isError).toBe(true);
    expect(writes(requests)).toHaveLength(0);
  });

  it.each([
    ["different minute", { tradedAtLocal: "2026-11-20T10:31:00" }],
    ["different net amount", { netAmount: "120.36" }],
    ["different contracts", { contracts: 2 }],
  ])("does not treat a trade with a %s as duplicate", async (_label, diff) => {
    const existing = tradeA({ id: 2, ...diff });
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET"
        ? json(200, { items: [existing], page: 1, size: 100, totalItems: 1, totalPages: 1 })
        : json(201, tradeA({ id: 8 })),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", OPEN_ARGS);
    expect(result.isError).toBeFalsy();
    expect(writes(requests)).toHaveLength(1);
  });

  it("checks every page of the list", async () => {
    const existing = tradeA({ id: 42 });
    const { fetch, requests } = fakeFetch((req) => {
      const page = Number(req.url.searchParams.get("page"));
      const items = page === 2 ? [existing] : [tradeA({ id: 100 + page, tradedAtLocal: "2026-11-20T15:59:00" })];
      return json(200, { items, page, size: 100, totalItems: 101, totalPages: 2 });
    });
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", OPEN_ARGS);
    expect(result.isError).toBe(true);
    expect((parsed(result) as Record<string, unknown>)["existingTradeIds"]).toEqual([42]);
    expect(requests.filter((r) => r.method === "GET")).toHaveLength(2);
  });

  it("rejects a duplicate close in lot mode (contracts not given) and passes with allowDuplicate", async () => {
    const existing = tradeA({ id: 4, action: "BTC", netAmount: "40.65", tradedAtLocal: "2026-11-25T14:00:00", contracts: 1 });
    const args = {
      accountId: 2,
      symbol: "IXQZ",
      expirationDate: "2026-12-18",
      strike: "50",
      optionType: "PUT",
      action: "BTC",
      lotTradeIds: [3],
      netAmount: "40.65",
      tradedAtLocal: "2026-11-25T14:00",
    };
    const { fetch, requests } = fakeFetch((req) =>
      req.method === "GET"
        ? json(200, { items: [existing], page: 1, size: 100, totalItems: 1, totalPages: 1 })
        : json(201, existing),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const rejected = await call(client, "record_option_close", args);
    expect(rejected.isError).toBe(true);
    expect((parsed(rejected) as Record<string, unknown>)["existingTradeIds"]).toEqual([4]);
    expect(writes(requests)).toHaveLength(0);

    const allowed = await call(client, "record_option_close", { ...args, allowDuplicate: true });
    expect(allowed.isError).toBeFalsy();
    expect(writes(requests)).toHaveLength(1);
  });
});

describe("backend unreachable / unexpected (acceptance 8)", () => {
  it("returns the Q286 message with the address and no stack, and works once the backend is up without restarting", async () => {
    let up = false;
    const { fetch } = fakeFetch(() => {
      if (!up) throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8080") });
      return json(200, ACCOUNTS);
    });
    const client = await connect({ apiUrl: undefined, fetch });

    for (const [name, args] of [
      ["list_accounts", {}],
      ["list_option_positions", { accountId: 2 }],
      ["record_option_open", OPEN_ARGS],
      ["record_option_close", { ...OPEN_ARGS, action: "BTC" }],
    ] as const) {
      const result = await call(client, name, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe("Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd");
    }

    up = true;
    const ok = await call(client, "list_accounts");
    expect(ok.isError).toBeFalsy();
    expect(parsed(ok)).toEqual([
      { id: 1, name: "默认账户" },
      { id: 2, name: "小账户" },
    ]);
  });

  it("reports a timeout without a stack", async () => {
    const fetchImpl = (_input: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    const client = await connect({ apiUrl: LOCAL, fetch: fetchImpl, timeoutMs: 20 });
    const result = await call(client, "list_accounts");
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("Option Manager 后端没有响应（http://localhost:8080 超时），请确认后端正在运行（start.cmd）后重试");
  });

  it("a non-JSON response is reported as an unexpected response with its HTTP status", async () => {
    const { fetch } = fakeFetch(() => new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "list_accounts");
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("后端返回了意外的响应");
    expect(text(result)).toContain("HTTP 502");
  });

  it("a 500 JSON error is passed through with a hint", async () => {
    const { fetch } = fakeFetch((req) =>
      req.method === "GET" ? emptyTradePage() : backendError(500, "INTERNAL_ERROR", "Internal server error", req.path),
    );
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "record_option_open", OPEN_ARGS);
    expect(result.isError).toBe(true);
    const body = parsed(result) as Record<string, unknown>;
    expect(body).toMatchObject({ httpStatus: 500, code: "INTERNAL_ERROR", message: "Internal server error" });
    expect(String(body["hint"])).toContain("后端返回了意外的响应");
  });
});

describe("OPTIONMGR_API_URL (Q286, Q292)", () => {
  it("uses the configured localhost port", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, ACCOUNTS));
    const client = await connect({ apiUrl: "http://127.0.0.1:18080/", fetch });
    await call(client, "list_accounts");
    expect(requests[0]!.url.toString()).toBe("http://127.0.0.1:18080/api/accounts");
  });

  it("refuses a non-local address for every tool and never sends a request", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, ACCOUNTS));
    const client = await connect({ apiUrl: "https://example.com", fetch });
    for (const [name, args] of [
      ["list_accounts", {}],
      ["list_option_positions", { accountId: 2 }],
      ["record_option_open", OPEN_ARGS],
      ["record_option_close", { ...OPEN_ARGS, action: "BTC", contracts: 1 }],
    ] as const) {
      const result = await call(client, name, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("OPTIONMGR_API_URL");
      expect(text(result)).toContain("只允许 localhost 或 127.0.0.1");
    }
    expect(requests).toHaveLength(0);
  });
});

describe("input schema (rule 3, edge cases)", () => {
  async function rejected(args: Record<string, unknown>, tool = "record_option_open") {
    const { fetch, requests } = fakeFetch(() => json(201, tradeA()));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
    return text(result);
  }

  it("rejects a numeric netAmount with '金额请用字符串'", async () => {
    expect(await rejected({ ...OPEN_ARGS, netAmount: 120.35 })).toContain("金额请用字符串");
  });

  it("rejects a numeric strike", async () => {
    expect(await rejected({ ...OPEN_ARGS, strike: 50 })).toContain("行权价请用字符串");
  });

  it("rejects accountId 'ALL' and non-integers", async () => {
    expect(await rejected({ ...OPEN_ARGS, accountId: "ALL" })).toContain("accountId");
    expect(await rejected({ accountId: 1.5 }, "list_option_positions")).toContain("accountId");
  });

  it("rejects an unknown action / option type", async () => {
    await rejected({ ...OPEN_ARGS, action: "BTC" });
    await rejected({ ...OPEN_ARGS, optionType: "put" });
  });

  it("rejects a missing required field", async () => {
    const { tradedAtLocal: _omit, ...rest } = OPEN_ARGS;
    await rejected(rest);
  });
});

describe("FEAT-061 rule 8 / acceptance 10: no tool description keeps the old premium-in-stock wording", () => {
  it.each(["已并入股票", "并入股票成本", "并入当次股票卖出实收", "权利金已计入股票", "期权已实现盈亏记 0.00", "盈亏 0.00", 'realizedPnl "0.00"'])(
    "no description contains %s",
    async (phrase) => {
      const { fetch } = fakeFetch(() => json(200, []));
      const { tools } = await (await connect({ apiUrl: LOCAL, fetch })).listTools();
      for (const t of tools) expect(t.description ?? "", t.name).not.toContain(phrase);
    },
  );
});
