import { describe, expect, it } from "vitest";
import { connected, describeFailures, run, set, type Bodies, type Json, type WrongValue } from "./accountHarness.js";
import { backendError, parsed, text, type RecordedRequest } from "./helpers.js";

// FEAT-072：交易记录、平仓记录、资金流水、按标的的盈亏。标的、账户、金额均为虚构（FEAT-046 场景 L、FEAT-070 场景 J）
const TRADES = "list_trades";
const CLOSED = "list_closed_trades";
const LEDGER = "get_cash_ledger";
const BY_SYMBOL = "get_pnl_by_symbol";
const CASH_PATH = "/api/cash/summary";
const LEDGER_PATH = "/api/cash/ledger";

/** 像后端一样分页 */
function paged(rows: Json[], req: RecordedRequest): Json {
  const page = Number(req.url.searchParams.get("page"));
  const size = Number(req.url.searchParams.get("size"));
  return {
    items: rows.slice((page - 1) * size, page * size), page, size, totalItems: rows.length,
    totalPages: Math.ceil(rows.length / size),
  };
}
const queries = (requests: RecordedRequest[], path: string) =>
  requests.filter((r) => r.path === path).map((r) => Object.fromEntries(r.url.searchParams));
const rowsOf = (account: Json | undefined, field: string) => account![field] as Json[];

// ---------------------------------------------------------------- 夹具

const optionRow = (id: number, action: string, extra: Json = {}): Json => ({
  id, tradedAt: "2026-11-16T15:30:00Z", tradedAtLocal: "2026-11-16T10:30:00", createdAt: "2026-11-16T15:31:00Z", action,
  contractLabel: "IXQZ 2026-11-27 65 C", symbol: "IXQZ", expirationDate: "2026-11-27", strike: "65", optionType: "CALL",
  multiplier: 100, contracts: 1, deliverableSymbol: "IXQZ", netAmount: "84.35", cashChange: "84.35",
  frozenChange: "0.00", realizedPnl: null, coveredLots: null, carriedFrom: null, ledgerEntryId: 9, note: null,
  hasAuditLog: false, ...extra,
});
const lot = (extra: Json): Json => ({
  tradeId: 4, action: "STO", tradedAt: "2026-11-02T15:00:00Z", tradedAtLocal: "2026-11-02T10:00:00", ...extra,
});
const OPTIONS: Record<string, Json[]> = {
  "1": [
    optionRow(11, "STO"),
    optionRow(9, "BTC", {
      netAmount: "20.00", cashChange: "-20.00", realizedPnl: "60.00", hasAuditLog: true, note: "提前平仓",
      coveredLots: [lot({ contracts: 1, netAmount: "80.00", frozen: "0.00", carriedFrom: null })],
    }),
    optionRow(8, "STO"),
    optionRow(6, "SPLIT_OPEN", { cashChange: "0.00", carriedFrom: lot({}), adjustedContract: {} }),
  ],
  "2": [10, 7, 5, 4].map((id) => optionRow(id, "STO")),
};
const stockRow = (id: number, type: string, extra: Json): Json => ({
  id, type, tradedAt: "2026-11-18T15:00:00Z", tradedAtLocal: "2026-11-18T10:00:00", tradeDate: null, symbol: "QRTV",
  shares: 100, fractionalShares: null, amount: "4800.00", pricePerShare: "48.0000", cashChange: "-4800.00",
  realizedPnl: null, soldCost: null, lotMode: null, soldLots: null, assignmentTradeId: null, exerciseTradeId: null,
  splitTradeId: null, split: null, assignment: null, exercise: null, note: null, hasAuditLog: false, editable: true, ...extra,
});
const SELL = stockRow(3, "SELL", {
  shares: 50, amount: "2450.00", pricePerShare: "49.0000", cashChange: "2450.00", realizedPnl: "50.00", soldCost: "2400.00",
  lotMode: "FIFO", soldLots: [lot({ tradeId: 2, type: "BUY", action: undefined, shares: 50, cost: "2400.00" })],
});
const STOCKS: Record<string, Json[]> = {
  "1": [stockRow(1, "TRANSFER_IN", { symbol: "IXQZ", tradeDate: "2026-10-01", amount: "5880.00", pricePerShare: "58.8000", cashChange: "0.00" })],
  "2": [SELL, stockRow(2, "BUY", {})],
};
const trades: Bodies = {
  "/api/option-trades": (id, req) => paged(OPTIONS[id]!, req),
  "/api/stock-trades": (id, req) => paged(STOCKS[id]!, req),
};

const closedRow = (type: string, id: number, extra: Json): Json => ({
  type, id, tradedAt: "2026-11-18T15:00:00Z", tradedAtLocal: "2026-11-18T10:00:00", action: "SELL", symbol: "QRTV",
  contractLabel: null, deliverableSymbol: null, closedDirection: null, contracts: null, shares: null,
  fractionalShares: null, openingNetTotal: "-2400.00", closeNetAmount: "2450.00", realizedPnl: "50.00", note: null,
  hasAuditLog: false, lots: [], ...extra,
});
const CLOSED_OPTION = closedRow("OPTION", 9, {
  action: "BTC", symbol: "IXQZ", contractLabel: "IXQZ 2026-11-27 65 C", deliverableSymbol: "IXQZ", closedDirection: "SHORT",
  contracts: 1, openingNetTotal: "80.00", closeNetAmount: "-20.00", realizedPnl: "60.00",
});
const closed: Bodies = {
  "/api/closed-trades": (id, req) => {
    const rows = id === "1" ? [CLOSED_OPTION] : [closedRow("STOCK", 3, { shares: 50 }), { ...CLOSED_OPTION, id: 7, realizedPnl: "30.00" }];
    return { ...paged(rows, req), filteredCount: rows.length, filteredRealizedPnlTotal: id === "1" ? "60.00" : "80.00" };
  },
};

let ledgerId = 1000;
const ledgerRow = (sourceType: string, date: string, extra: Json = {}): Json => ({
  accountId: 1, accountName: "甲", id: ledgerId++, sourceId: 5, occurredAt: `${date}T14:30:00Z`,
  occurredAtLocal: `${date}T09:30:00`, sourceType, symbol: null, amount: "1.00", balanceAfter: "100.00",
  frozenChange: "0.00", description: null, remark: null, hasAuditLog: false, ...extra,
});
const many = (count: number, sourceType: string, date: string) => Array.from({ length: count }, () => ledgerRow(sourceType, date));
const cashBody = (id: string): Json =>
  id === "1"
    ? { totalCash: "50263.05", frozenCash: "5000.00", availableCash: "45263.05" }
    : { totalCash: "17860.00", frozenCash: "9500.00", availableCash: "8360.00" };
const ledger = (rows: Record<string, Json[]>): Bodies => ({
  [CASH_PATH]: cashBody,
  [LEDGER_PATH]: (id, req) => paged(rows[id] ?? [], req),
});
const SCENARIO_L = ledger({
  "1": [
    ledgerRow("OPTION_OPEN", "2026-11-16", { sourceId: 11, balanceAfter: "50263.05", description: "卖出开仓 IXQZ" }),
    ...many(3, "OPTION_CLOSE", "2026-11-10"),
    ledgerRow("DEPOSIT", "2026-10-01", { sourceId: 1, amount: "50000.00", balanceAfter: "50000.00", remark: "首次入金" }),
  ],
  "2": [...many(4, "OPTION_OPEN", "2026-11-18"), ...many(2, "STOCK_BUY", "2026-11-03"), ledgerRow("DEPOSIT", "2026-10-01", { amount: "20000.00" })],
});
const J = ledger({
  "1": [
    ledgerRow("OPTION_CLOSE", "2026-12-28"),
    ledgerRow("DIVIDEND", "2026-12-24", { amount: "5.00" }),
    ledgerRow("DIVIDEND", "2026-12-24", { amount: "8.00", symbol: "MNOX" }),
    ledgerRow("DIVIDEND", "2026-12-24", { amount: "12.00", symbol: "QRTV" }),
    ledgerRow("FEE", "2026-12-23", { amount: "-25.00" }),
    ledgerRow("STOCK_SELL", "2026-12-22"),
    ledgerRow("INTEREST", "2026-12-22", { amount: "3.20" }),
    ledgerRow("DIVIDEND", "2026-12-21", { amount: "45.00", symbol: "ZEXA" }),
    ledgerRow("DEPOSIT", "2026-12-14"),
  ],
  "2": [
    ledgerRow("INTEREST", "2026-12-22", { amount: "1.80" }),
    ledgerRow("DIVIDEND", "2026-12-21", { amount: "2.00", symbol: "ZEXA" }),
  ],
});

const group = (closedCount: number, realizedPnl: string): Json => ({ closedCount, realizedPnl });
const NONE = group(0, "0.00");
const symbolRow = (symbol: string | null, option: Json, stock: Json, dividends: string | null): Json => ({
  symbol, closedCount: (option["closedCount"] as number) + (stock["closedCount"] as number),
  realizedPnl: option["closedCount"] === 0 ? stock["realizedPnl"] : option["realizedPnl"], option, stock, dividends,
});
const SYMBOLS = [
  symbolRow("ZEXA", group(1, "68.70"), NONE, "45.00"), symbolRow("QRTV", NONE, group(1, "30.00"), "12.00"),
  symbolRow("MNOX", NONE, NONE, "8.00"), symbolRow(null, NONE, NONE, "5.00"),
];
const bySymbol: Bodies = {
  "/api/pnl-summary": (id) => ({
    // 顶层日期是筛选条件，ALL 时为 null；实际日期在 period
    startDate: null, endDate: null, period: { range: "ALL", startDate: "2026-12-14", endDate: "2026-12-29" },
    ...(id === "1"
      ? { closedCount: 2, realizedPnlTotal: "98.70", option: group(1, "68.70"), stock: group(1, "30.00"),
          dividends: "70.00", interest: "3.20", accountFees: "-25.00", symbolTable: SYMBOLS }
      : { closedCount: 0, realizedPnlTotal: "0.00", option: NONE, stock: NONE,
          dividends: "2.00", interest: "1.80", accountFees: null, symbolTable: [symbolRow("ZEXA", NONE, NONE, "2.00")] }),
    allTime: { dividends: "999.00" }, bySymbol: [], byMonth: [], unrealized: {},
  }),
};

// ---------------------------------------------------------------- 交易记录

describe(TRADES, () => {
  it("acceptance 1: option trades, newest first, paged per account, only the agreed fields", async () => {
    const { result, accounts, requests } = await run(TRADES, trades, { kind: "OPTION", size: 2 });
    expect(parsed(result)).toMatchObject({ kind: "OPTION", page: 1, size: 2 });
    expect(accounts.map((a) => rowsOf(a, "trades").map((t) => t["id"]))).toEqual([[11, 9], [10, 7]]);
    for (const a of accounts) {
      expect(a).toMatchObject({ totalItems: 4, remaining: 2, message: "还有 2 条没有列出，用 page: 2 继续查看" });
    }
    expect(rowsOf(accounts[0], "trades")[1]).toEqual({
      id: 9, tradedAtLocal: "2026-11-16T10:30:00", action: "BTC", contractLabel: "IXQZ 2026-11-27 65 C", symbol: "IXQZ",
      expirationDate: "2026-11-27", strike: "65", optionType: "CALL", multiplier: 100, contracts: 1,
      deliverableSymbol: "IXQZ", netAmount: "20.00", cashChange: "-20.00", realizedPnl: "60.00",
      coveredLots: [{ tradeId: 4, action: "STO", tradedAtLocal: "2026-11-02T10:00:00", contracts: 1, netAmount: "80.00" }],
      carriedFrom: null, note: "提前平仓", hasAuditLog: true,
    });
    expect(requests.map((r) => [r.method, r.path, r.headers["x-account-id"]])).toEqual([
      ["GET", "/api/accounts", undefined], ["GET", "/api/option-trades", "1"], ["GET", "/api/option-trades", "2"],
    ]);

    const second = (await run(TRADES, trades, { kind: "OPTION", size: 2, page: 2 })).accounts;
    expect(second.map((a) => rowsOf(a, "trades").map((t) => t["id"]))).toEqual([[8, 6], [5, 4]]);
    for (const a of second) {
      expect(a["remaining"]).toBe(0);
      expect(a).not.toHaveProperty("message");
    }
    expect(rowsOf(second[0], "trades")[1]!["carriedFrom"]).toEqual({ tradeId: 4, action: "STO", tradedAtLocal: "2026-11-02T10:00:00" });
  });

  it("a split removal has a realized P&L of 0.00, not null, and its lots", async () => {
    const removed = optionRow(12, "SPLIT_REMOVE", {
      netAmount: "0.00", cashChange: "0.00", realizedPnl: "0.00",
      coveredLots: [lot({ contracts: 1, netAmount: "80.00", frozen: "0.00", carriedFrom: null })],
    });
    const { accounts } = await run(TRADES, { "/api/option-trades": (_id, req) => paged([removed], req) }, { kind: "OPTION", accountId: 1 });
    expect(rowsOf(accounts[0], "trades")).toMatchObject([
      { action: "SPLIT_REMOVE", netAmount: "0.00", realizedPnl: "0.00", coveredLots: [{ tradeId: 4, contracts: 1, netAmount: "80.00" }] },
    ]);
  });

  it("acceptance 2: passes every filter on; the backend's 400 comes back unchanged", async () => {
    const filters = { symbol: "qrtv", startDate: "2026-11-01", endDate: "2026-11-30", expirationDate: "2026-11-27", strike: "65", optionType: "CALL" };
    const { requests } = await run(TRADES, trades, { kind: "OPTION", accountId: 1, actions: ["STO", "BTO"], ...filters });
    expect(queries(requests, "/api/option-trades")).toEqual([{ ...filters, action: "STO,BTO", page: "1", size: "20" }]);

    const details = [{ field: "action", message: "方向只能是 STO、BTO" }];
    const { result } = await run(TRADES, {
      "/api/option-trades": (_id, req) => backendError(400, "BAD_REQUEST", "Invalid parameter", req.path, details),
    }, { kind: "OPTION", actions: ["XYZ"] });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 400, code: "BAD_REQUEST", details });
  });

  it("acceptance 3: stock trades; the type is returned as action and sent as type", async () => {
    const { accounts, requests } = await run(TRADES, trades, { kind: "STOCK", actions: ["SELL", "BUY", "TRANSFER_IN"] });
    expect(rowsOf(accounts[0], "trades")).toMatchObject([
      { action: "TRANSFER_IN", symbol: "IXQZ", shares: 100, amount: "5880.00", cashChange: "0.00", tradeDate: "2026-10-01" },
    ]);
    expect(rowsOf(accounts[1], "trades").map((t) => t["action"])).toEqual(["SELL", "BUY"]);
    expect(rowsOf(accounts[1], "trades")[0]).toEqual({
      id: 3, tradedAtLocal: "2026-11-18T10:00:00", action: "SELL", tradeDate: null, symbol: "QRTV", shares: 50,
      fractionalShares: null, amount: "2450.00", pricePerShare: "49.0000", cashChange: "2450.00", realizedPnl: "50.00",
      soldCost: "2400.00", lotMode: "FIFO",
      soldLots: [{ tradeId: 2, type: "BUY", tradedAtLocal: "2026-11-02T10:00:00", shares: 50, cost: "2400.00" }],
      assignmentTradeId: null, exerciseTradeId: null, splitTradeId: null, split: null, note: null, hasAuditLog: false,
    });
    expect(queries(requests, "/api/stock-trades")[0]).toEqual({ type: "SELL,BUY,TRANSFER_IN", page: "1", size: "20" });
  });

  it("a split has no shares or amount but its ratio", async () => {
    const split = stockRow(8, "SPLIT", {
      tradeDate: "2026-11-18", shares: null, amount: null, pricePerShare: null, cashChange: "0.00",
      split: { ratioLabel: "1 拆 2", effectiveDate: "2026-11-18", sharesBefore: 100, sharesAfter: 200, lots: [], options: [] },
    });
    const { accounts } = await run(TRADES, { "/api/stock-trades": (_id, req) => paged([split], req) }, { kind: "STOCK", accountId: 1 });
    expect(rowsOf(accounts[0], "trades")[0]).toMatchObject({
      shares: null, amount: null, split: { ratioLabel: "1 拆 2", effectiveDate: "2026-11-18", sharesBefore: 100, sharesAfter: 200 },
    });
    expect(rowsOf(accounts[0], "trades")[0]!["split"]).not.toHaveProperty("lots");
  });

  it.each([{ strike: "65" }, { expirationDate: "2026-11-27" }, { optionType: "CALL" }])(
    "acceptance 3: %j with STOCK is refused without a request", async (args) => {
      const { result, requests } = await run(TRADES, trades, { kind: "STOCK", ...args });
      expect(result.isError).toBe(true);
      expect(text(result)).toBe("expirationDate、strike、optionType 只用于 kind: OPTION");
      expect(requests).toEqual([]);
    });
});

// ---------------------------------------------------------------- 平仓记录

describe(CLOSED, () => {
  it("acceptance 4: count and total cover every match, not only the page", async () => {
    const { result, accounts, requests } = await run(CLOSED, closed, { size: 1 });
    expect(Object.keys(parsed(result) as Json)).toEqual(["page", "size", "accounts"]);
    expect(accounts[0]).toMatchObject({ closedCount: 1, realizedPnlTotal: "60.00", totalItems: 1, remaining: 0 });
    expect(accounts[1]).toEqual({
      accountId: 2, accountName: "乙", closedCount: 2, realizedPnlTotal: "80.00", totalItems: 2, remaining: 1,
      message: "还有 1 条没有列出，用 page: 2 继续查看",
      trades: [{
        type: "STOCK", id: 3, tradedAtLocal: "2026-11-18T10:00:00", action: "SELL", symbol: "QRTV", contractLabel: null,
        deliverableSymbol: null, closedDirection: null, contracts: null, shares: 50, fractionalShares: null,
        openingNetTotal: "-2400.00", closeNetAmount: "2450.00", realizedPnl: "50.00", note: null,
      }],
    });
    expect(queries(requests, "/api/closed-trades")[0]).toEqual({ page: "1", size: "1" });
  });

  it("acceptance 4: passes type, symbol and dates on", async () => {
    const filters = { type: "OPTION", symbol: "ZEXA", startDate: "2026-11-01", endDate: "2026-11-30" };
    const { requests } = await run(CLOSED, closed, { accountId: 1, ...filters });
    expect(queries(requests, "/api/closed-trades")).toEqual([{ ...filters, page: "1", size: "20" }]);
  });
});

// ---------------------------------------------------------------- 资金流水

describe(LEDGER, () => {
  it("acceptance 5: cash now, no trades by default but their count", async () => {
    const { accounts } = await run(LEDGER, SCENARIO_L);
    expect(accounts[0]).toEqual({
      accountId: 1, accountName: "甲", totalCash: "50263.05", frozenCash: "5000.00", availableCash: "45263.05",
      totalItems: 1, remaining: 0, tradeRowCount: 4,
      entries: [{
        id: 1, occurredAtLocal: "2026-10-01T09:30:00", type: "DEPOSIT", sourceType: "DEPOSIT", symbol: null,
        amount: "50000.00", balanceAfter: "50000.00", description: null, note: "首次入金",
      }],
    });
    expect(accounts[1]).toMatchObject({ totalCash: "17860.00", availableCash: "8360.00", totalItems: 1, tradeRowCount: 6 });
  });

  it("acceptance 5: TRADE lists the trades with their own id and has no tradeRowCount", async () => {
    const { accounts } = await run(LEDGER, SCENARIO_L, { types: ["TRADE"] });
    expect(accounts.map((a) => a["totalItems"])).toEqual([4, 6]);
    expect(rowsOf(accounts[0], "entries")[0]).toMatchObject({
      id: 11, type: "TRADE", sourceType: "OPTION_OPEN", balanceAfter: "50263.05", description: "卖出开仓 IXQZ",
    });
    expect(accounts[0]).not.toHaveProperty("tradeRowCount");
  });

  it("acceptance 6: by type", async () => {
    const { accounts } = await run(LEDGER, J, { types: ["DIVIDEND"] });
    expect(accounts.map((a) => rowsOf(a, "entries").map((e) => [e["symbol"], e["amount"]]))).toEqual([
      [[null, "5.00"], ["MNOX", "8.00"], ["QRTV", "12.00"], ["ZEXA", "45.00"]], [["ZEXA", "2.00"]],
    ]);
  });

  it("acceptance 6: by date, both ends included; tradeRowCount is of the same dates", async () => {
    const { accounts } = await run(LEDGER, J, { startDate: "2026-12-22", endDate: "2026-12-23" });
    expect(accounts.map((a) => rowsOf(a, "entries").map((e) => [e["type"], e["amount"]]))).toEqual([
      [["FEE", "-25.00"], ["INTEREST", "3.20"]], [["INTEREST", "1.80"]],
    ]);
    expect(accounts.map((a) => a["tradeRowCount"])).toEqual([1, 0]);
  });

  it.each([
    [{ startDate: "2026-12-23" }, 4, 1],
    [{ endDate: "2026-12-21" }, 2, 0],
    [{ startDate: " ", endDate: "" }, 7, 2],
  ])("one end or blank dates: %j", async (args, totalItems, tradeRowCount) => {
    const { accounts } = await run(LEDGER, J, { accountId: 1, ...args });
    expect(accounts[0]).toMatchObject({ totalItems, tradeRowCount });
  });

  const late = () => [
    ...many(100, "OPTION_OPEN", "2026-12-20"), ...many(50, "STOCK_BUY", "2026-12-10"),
    ...many(3, "DIVIDEND", "2026-12-09"), ...many(100, "OPTION_CLOSE", "2026-11-20"), ledgerRow("DIVIDEND", "2026-10-05"),
  ];

  it("acceptance 6: finds rows after the 100th, counts all of them and pages the result", async () => {
    const bodies = ledger({ "1": late() });
    const { accounts, requests } = await run(LEDGER, bodies, { accountId: 1, types: ["DIVIDEND"], size: 3 });
    expect(accounts[0]).toMatchObject({ totalItems: 4, remaining: 1, message: "还有 1 条没有列出，用 page: 2 继续查看", tradeRowCount: 250 });
    expect(rowsOf(accounts[0], "entries")).toHaveLength(3);
    expect(queries(requests, LEDGER_PATH)).toEqual(["1", "2", "3"].map((page) => ({ page, size: "100" })));

    const second = (await run(LEDGER, bodies, { accountId: 1, types: ["DIVIDEND"], size: 3, page: 2 })).accounts[0];
    expect(rowsOf(second, "entries").map((e) => e["occurredAtLocal"])).toEqual(["2026-10-05T09:30:00"]);
    expect(second!["remaining"]).toBe(0);
  });

  it("stops reading at the first page ending before startDate, not at endDate", async () => {
    const start = await run(LEDGER, ledger({ "1": late() }), { accountId: 1, startDate: "2026-12-01" });
    expect(queries(start.requests, LEDGER_PATH).map((q) => q["page"])).toEqual(["1", "2"]);
    expect(start.accounts[0]).toMatchObject({ totalItems: 3, tradeRowCount: 150 });
    const end = await run(LEDGER, ledger({ "1": late() }), { accountId: 1, endDate: "2026-12-09" });
    expect(queries(end.requests, LEDGER_PATH)).toHaveLength(3);
    expect(end.accounts[0]).toMatchObject({ totalItems: 4, tradeRowCount: 100 });
  });

  it("reads on when the last row of a page is on startDate itself", async () => {
    const rows = [...many(100, "OPTION_OPEN", "2026-12-20"), ledgerRow("DIVIDEND", "2026-12-20"), ledgerRow("DIVIDEND", "2026-12-19")];
    const { accounts } = await run(LEDGER, ledger({ "1": rows }), { accountId: 1, startDate: "2026-12-20" });
    expect(accounts[0]).toMatchObject({ totalItems: 1, tradeRowCount: 100 });
  });

  it.each([
    ["500", 500, "INTERNAL_ERROR"],
    ["400", 400, "BAD_REQUEST"],
  ])("acceptance 8: a %s on page 2 fails the whole tool, it is not an empty or partial ledger", async (_name, status, code) => {
    const rows = late();
    const { result, requests } = await run(LEDGER, {
      [CASH_PATH]: cashBody,
      [LEDGER_PATH]: (_id, req) =>
        req.url.searchParams.get("page") === "2" ? backendError(status, code, "failed", req.path) : paged(rows, req),
    }, { accountId: 1 });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: status, code });
    expect(text(result)).not.toContain("entries");
    expect(queries(requests, LEDGER_PATH)).toHaveLength(2);
  });

  it.each([
    ["a row added at the top (total and a repeated row)", (rows: Json[]) => [ledgerRow("FEE", "2026-12-21"), ...rows]],
    ["a row deleted (total)", (rows: Json[]) => rows.slice(1)],
    ["a row moved to the top (same total, repeated row)", (rows: Json[]) => [rows.at(-1)!, ...rows.slice(0, -1)]],
  ])("fails when the data changes between pages: %s", async (_name, change) => {
    const rows = late();
    const { result } = await run(LEDGER, {
      [CASH_PATH]: cashBody,
      [LEDGER_PATH]: (_id, req) => paged(req.url.searchParams.get("page") === "1" ? rows : change(rows), req),
    }, { accountId: 1 });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("读取资金流水时数据有变动，请再调用一次");
  });

  it("an unknown source type counts as a trade", async () => {
    const { accounts } = await run(LEDGER, ledger({ "1": [ledgerRow("SOMETHING_NEW", "2026-12-20")] }), { accountId: 1, types: ["TRADE"] });
    expect(rowsOf(accounts[0], "entries")).toMatchObject([{ type: "TRADE", sourceType: "SOMETHING_NEW" }]);
  });

  it("an account without records is empty, not an error", async () => {
    const { accounts } = await run(LEDGER, ledger({}), { accountId: 1 });
    expect(accounts[0]).toMatchObject({ totalItems: 0, remaining: 0, tradeRowCount: 0, entries: [] });
  });

  it.each([
    [{ startDate: "2026-02-30" }, "startDate：日期格式不正确（YYYY-MM-DD）"],
    [{ startDate: "2026-13-01" }, "startDate：日期格式不正确（YYYY-MM-DD）"],
    [{ endDate: "12/31/2026" }, "endDate：日期格式不正确（YYYY-MM-DD）"],
    [{ endDate: "2026-1-5" }, "endDate：日期格式不正确（YYYY-MM-DD）"],
    [{ startDate: "2026-12-02", endDate: "2026-12-01" }, "开始日期不能晚于结束日期"],
  ])("%j is refused without a request", async (args, message) => {
    const { result, requests } = await run(LEDGER, J, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(message);
    expect(requests).toEqual([]);
  });
});

// ---------------------------------------------------------------- 按标的的盈亏

describe(BY_SYMBOL, () => {
  it("acceptance 7: rows and order of the backend, dates of the period, nulls kept", async () => {
    const { result, requests } = await run(BY_SYMBOL, bySymbol);
    expect(parsed(result)).toEqual({
      range: "ALL",
      accounts: [
        {
          accountId: 1, accountName: "甲", startDate: "2026-12-14", endDate: "2026-12-29", closedCount: 2,
          realizedPnlTotal: "98.70", option: group(1, "68.70"), stock: group(1, "30.00"), dividends: "70.00",
          interest: "3.20", accountFees: "-25.00", symbols: SYMBOLS,
        },
        {
          accountId: 2, accountName: "乙", startDate: "2026-12-14", endDate: "2026-12-29", closedCount: 0,
          realizedPnlTotal: "0.00", option: NONE, stock: NONE, dividends: "2.00", interest: "1.80", accountFees: null,
          symbols: [symbolRow("ZEXA", NONE, NONE, "2.00")],
        },
      ],
    });
    // 没传时也发送：后端不带 range 时走旧规则
    expect(queries(requests, "/api/pnl-summary")).toEqual([{ range: "ALL" }, { range: "ALL" }]);
  });

  it("acceptance 7: passes a custom range on; dates alone are sent with range=ALL for the backend to refuse", async () => {
    const custom = { range: "CUSTOM", startDate: "2026-12-24", endDate: "2026-12-28" };
    expect(queries((await run(BY_SYMBOL, bySymbol, { accountId: 1, ...custom })).requests, "/api/pnl-summary")).toEqual([custom]);
    const details = [{ field: "range", message: "只有自定义范围可以指定开始 / 结束日期" }];
    const { result, requests } = await run(BY_SYMBOL, {
      "/api/pnl-summary": (_id, req) => backendError(400, "VALIDATION_ERROR", "Request validation failed", req.path, details),
    }, { accountId: 1, startDate: "2026-12-24" });
    expect(queries(requests, "/api/pnl-summary")).toEqual([{ range: "ALL", startDate: "2026-12-24" }]);
    expect(parsed(result)).toMatchObject({ httpStatus: 400, details });
  });
});

// ---------------------------------------------------------------- 共同规则（验收 8、9）

const only = (path: string, bodies: Bodies): Bodies => ({ [path]: bodies[path]! });
const wrong = (path: string, ...changes: ((body: any) => void)[]): WrongValue[] => changes.map((c) => [path, set(c)]);

describe("OPTION", () => describeFailures(TRADES, only("/api/option-trades", trades), wrong("/api/option-trades",
  (b) => (b.items = null), (b) => (b.totalItems = "4"), (b) => (b.items[0].netAmount = 84.35), (b) => (b.items[0].hasAuditLog = "no"),
  (b) => (b.items[0].coveredLots = {}),
), { kind: "OPTION" }));
describe("STOCK", () => describeFailures(TRADES, only("/api/stock-trades", trades), wrong("/api/stock-trades",
  (b) => (b.items[0].shares = "100"), (b) => (b.items[0].amount = 5880), (b) => (b.items[0].split = "1:2"),
), { kind: "STOCK" }));
describeFailures(CLOSED, closed, wrong("/api/closed-trades",
  (b) => (b.items = {}), (b) => (b.filteredCount = null), (b) => (b.filteredRealizedPnlTotal = 60), (b) => (b.items[0].id = "9"),
));
describeFailures(LEDGER, SCENARIO_L, [
  ...wrong(CASH_PATH, (b) => (b.totalCash = 50263.05)),
  ...wrong(LEDGER_PATH, (b) => (b.items = null), (b) => (b.totalPages = null), (b) => (b.items[0].amount = 1),
    (b) => (b.items[0].occurredAtLocal = null), (b) => (b.items[0].id = null)),
]);
describeFailures(BY_SYMBOL, bySymbol, wrong("/api/pnl-summary",
  (b) => (b.symbolTable = null), (b) => (b.realizedPnlTotal = 98.7), (b) => (b.period = null), (b) => (b.symbolTable[0].closedCount = "1"),
));

describe("parameters", () => {
  const OPTION = { kind: "OPTION" };
  const TYPES = "types 只能是 DEPOSIT、WITHDRAWAL、FEE、DIVIDEND、INTEREST、TRADE";
  it.each([
    [TRADES, {}, "kind 必须是 OPTION（期权）或 STOCK（股票）"],
    [TRADES, { kind: "FUTURE" }, "kind 必须是 OPTION（期权）或 STOCK（股票）"],
    [TRADES, { ...OPTION, actions: [] }, "actions 至少填一个类型，不要填空白"],
    [TRADES, { ...OPTION, actions: ["STO", " "] }, "actions 至少填一个类型，不要填空白"],
    [TRADES, { ...OPTION, strike: 65 }, "strike"],
    [TRADES, { ...OPTION, size: 101 }, "size 请用 1 到 100 的整数"],
    [CLOSED, { type: "ALL" }, "type 只能是 OPTION 或 STOCK"],
    [CLOSED, { page: 0 }, "page 请用从 1 开始的整数"],
    [LEDGER, { types: [] }, "types 至少填一个类型"],
    [LEDGER, { types: ["OPTION_OPEN"] }, TYPES],
    [BY_SYMBOL, { range: "LAST_WEEK" }, "range 只能是"],
    [BY_SYMBOL, { page: 1 }, "本工具没有这些参数：page"],
  ] as const)("%s %j is refused without a request", async (tool, args, message) => {
    const { result, requests } = await run(tool, {}, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(requests).toEqual([]);
  });
});

describe("tools/list (acceptance 9)", () => {
  const list = async () => (await (await connected({})).client.listTools()).tools;

  it.each([
    [TRADES, ["kind", "accountId", "symbol", "startDate", "endDate", "actions", "expirationDate", "strike", "optionType", "page", "size"], ["kind"],
      ["还有多少条", "都是美东", "权利金不是盈亏", "SPLIT_OPEN 的 netAmount 是原开仓结转来的同一笔权利金，不是新收付，不要重复计算。", "不含股息、利息、费用", "不是 0", "不要重复计算", "list_option_positions", "list_closed_trades", "get_pnl_by_symbol", "get_period_pnl", "list_roll_chains", "get_cash_ledger"]],
    [CLOSED, ["accountId", "type", "symbol", "startDate", "endDate", "page", "size"], [],
      ["还有多少条", "不要自己把列表加起来", "作废按到期日", "不含股息、利息、账户费用", "算 2 笔", "不要用笔数算胜率", "list_trades", "get_pnl_by_symbol", "get_period_pnl", "list_roll_chains"]],
    [LEDGER, ["accountId", "types", "startDate", "endDate", "page", "size"], [],
      ["默认不含 TRADE", "tradeRowCount", "入金、出金不是盈亏", "不含持仓市值", "还有多少条", "get_pnl_by_symbol", "list_trades"]],
    [BY_SYMBOL, ["accountId", "range", "startDate", "endDate"], [],
      ["不要加进已实现", "不含仍持有的持仓", "null 表示没有", "都是美东", "权利金在平仓前不计入", "不要用笔数算胜率", "get_period_pnl", "list_closed_trades", "get_cash_ledger"]],
  ])("%s is read-only and says every point", async (name, parameters, required, phrases) => {
    const tool = (await list()).find((t) => t.name === name)!;
    expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual([...parameters].sort());
    expect(tool.inputSchema.required ?? []).toEqual(required);
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true, openWorldHint: false });
    for (const phrase of [...phrases, "请用户到网页", "本工具不连接券商、不下任何真实订单。"]) expect(tool.description).toContain(phrase);
    expect(tool.description!.length).toBeLessThan(2048);
  });

  it("the older descriptions point to the new tools", async () => {
    const tools = await list();
    const description = (name: string) => tools.find((t) => t.name === name)!.description!;
    expect(description("get_period_pnl")).toContain("费用用 get_pnl_by_symbol 看");
    expect(description("record_cash_income")).toContain("可以用 get_cash_ledger 核对是否已经记入。");
    for (const t of tools) expect(t.description!.length).toBeLessThan(2048);
  });
});
