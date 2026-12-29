import { describe, expect, it } from "vitest";
import { CASH_MAY_BE_SAVED, FRACTION_MAY_BE_RECORDED, SPLIT_MAY_BE_RECORDED } from "../src/splits.js";
import { backendError, call, connect, fakeFetch, json, parsed, text, type Handler, type RecordedRequest } from "./helpers.js";

// FEAT-060：场景 S / P（账户 2；ZEXA、ZEXA1 为虚构代码）
const LOCAL = "http://localhost:8080";
const NOT_RUNNING = "Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd";

const SPLIT_ARGS = { accountId: 2, symbol: "ZEXA", effectiveDate: "2026-12-07", ratioOld: 8, ratioNew: 1 };
const ADJ = { expirationDate: "2027-01-15", strike: "5", optionType: "CALL", newSymbol: "zexa1" };
const FRACTION_ARGS = { accountId: 2, fractionId: 4, amount: "46.00", cashDate: "2026-12-10" };
const CASH_ARGS = { accountId: 2, symbol: "ZEXA1", expirationDate: "2027-01-15", strike: "5", optionType: "CALL", cashPerContract: "22.50" };

const SPLIT = ["record_stock_split", SPLIT_ARGS] as const;
const FRACTION = ["record_fractional_cash", FRACTION_ARGS] as const;
const CASH = ["set_adjusted_option_cash", CASH_ARGS] as const;
const WRITES = [
  [...SPLIT, SPLIT_MAY_BE_RECORDED],
  [...FRACTION, FRACTION_MAY_BE_RECORDED],
  [...CASH, CASH_MAY_BE_SAVED],
] as const;

const PREVIEW = {
  symbol: "ZEXA",
  kind: "REVERSE_SPLIT",
  ratioOld: 8,
  ratioNew: 1,
  ratioLabel: "合股 8 : 1",
  effectiveDate: "2026-12-07",
  sharesBefore: 124,
  sharesAfter: 15,
  costBefore: "1172.00",
  costAfter: "1132.87",
  fraction: { fractionalShares: "0.5000", cost: "39.13", status: null },
  lots: [
    { tradeId: 1, sharesBefore: 90, sharesAfter: 11 },
    { tradeId: 2, sharesBefore: 34, sharesAfter: 4 },
  ],
  options: [],
};

function splitRecord(id: number, tradeDate: string, ratioOld: number, ratioNew: number) {
  return {
    accountId: 2,
    id,
    type: "SPLIT",
    symbol: "ZEXA",
    shares: null,
    amount: null,
    tradedAtLocal: `${tradeDate}T09:30:00`,
    tradeDate,
    split: { ratioOld, ratioNew, ratioLabel: ratioOld > ratioNew ? `合股 ${ratioOld} : ${ratioNew}` : `拆股 ${ratioOld} : ${ratioNew}`, sharesAfter: 15 },
  };
}

function page(items: unknown[], pageNo = 1, totalPages = 1) {
  return json(200, { items, page: pageNo, size: 100, totalItems: items.length, totalPages });
}

const writes = (requests: RecordedRequest[]) => requests.filter((r) => r.method !== "GET");

async function backend(write: Handler, list: Handler = () => page([])) {
  const { fetch, requests } = fakeFetch((req) => (req.method === "GET" ? list(req) : write(req)));
  return { client: await connect({ apiUrl: LOCAL, fetch }), requests };
}

/** 指定方法的请求一直不返回，直到客户端超时中止 */
async function hanging(method: string) {
  const { fetch: answer, requests } = fakeFetch(() => page([]));
  const client = await connect({
    apiUrl: LOCAL,
    timeoutMs: 20,
    fetch: async (input, init) => {
      const response = await answer(input, init);
      if ((init?.method ?? "GET") !== method) return response;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    },
  });
  return { client, requests };
}

async function tools() {
  const { fetch } = fakeFetch(() => json(200, []));
  const { tools: list } = await (await connect({ apiUrl: LOCAL, fetch })).listTools();
  return Object.fromEntries(list.map((t) => [t.name, t]));
}

describe("tools/list (acceptance 9)", () => {
  const A = "只能用用户说的或券商记录里的";
  const B = "每 8 股变 1 股";
  const C = "先调 preview_stock_split";
  const D = "零股挂为待现金入账";
  const F = "不要用别的工具代替";
  const F_CASH = "也不要用入金或股息记零股现金";
  const G = "不是入账日";
  const H = "不得自行编造";
  const I = "不能修改或删除";

  it.each([
    ["preview_stock_split", [A, B, C, F, F_CASH, G, H, I, "不写入", "已实现恒为 0.00", "占位数字"]],
    ["record_stock_split", [A, B, C, D, F, F_CASH, G, H, I, "已实现恒为 0.00", "不看生效日", "allowDuplicate", "可能已经记入", "list_stock_positions"]],
    ["record_fractional_cash", [I, "不得估算", "总额", "pendingFractions", "splitTradeId", "复述", "不要用入金、股息或 record_stock_sell 记零股现金", "该零股已经入账", "可能已经记入"]],
    ["set_adjusted_option_cash", ["OCC", "不得按零股比例", "复述", "不能清空", "只影响估值", "可能已经保存"]],
  ] as const)("%s carries every applicable rule 5 point and is shorter than 2048 characters", async (name, phrases) => {
    const description = (await tools())[name]!.description ?? "";
    for (const phrase of phrases) expect(description, phrase).toContain(phrase);
    expect(description).toContain("不下任何真实订单");
    expect(description.length).toBeLessThan(2048);
  });

  it("parameters and required fields of the 4 new tools; the list tools keep accountId / symbol", async () => {
    const byName = await tools();
    const params = (n: string) => Object.keys(byName[n]!.inputSchema.properties ?? {}).sort();
    const required = (n: string) => [...(byName[n]!.inputSchema.required ?? [])].sort();
    expect(params("preview_stock_split")).toEqual(["accountId", "adjustedOptions", "effectiveDate", "ratioNew", "ratioOld", "symbol"]);
    expect(required("preview_stock_split")).toEqual(["accountId", "effectiveDate", "ratioNew", "ratioOld", "symbol"]);
    expect(params("record_stock_split")).toEqual(
      ["accountId", "adjustedOptions", "allowDuplicate", "effectiveDate", "note", "ratioNew", "ratioOld", "symbol"],
    );
    expect(required("record_stock_split")).toEqual(["accountId", "effectiveDate", "ratioNew", "ratioOld", "symbol"]);
    expect(params("record_fractional_cash")).toEqual(["accountId", "amount", "cashDate", "fractionId", "note"]);
    expect(required("record_fractional_cash")).toEqual(["accountId", "amount", "cashDate", "fractionId"]);
    expect(params("set_adjusted_option_cash")).toEqual(
      ["accountId", "cashPerContract", "expirationDate", "optionType", "strike", "symbol"],
    );
    expect(required("set_adjusted_option_cash")).toEqual(params("set_adjusted_option_cash"));
    expect(params("list_stock_positions")).toEqual(["accountId", "symbol"]);
    expect(params("list_option_positions")).toEqual(["accountId", "symbol"]);
    expect(byName["preview_stock_split"]!.annotations?.readOnlyHint).toBe(true);
    expect(byName["set_adjusted_option_cash"]!.annotations?.idempotentHint).toBe(true);
    expect(byName["list_stock_positions"]!.description).toContain("originalShares 是录入时的股数，有调整信息时以 remainingShares 为准");
    expect(byName["list_stock_positions"]!.description).toContain("待入账零股不算持股");
    expect(byName["list_option_positions"]!.description).toContain("set_adjusted_option_cash");
  });
});

describe("preview_stock_split (acceptance 1, 4)", () => {
  it("POSTs the preview, maps adjustedOptions to optionAdjustments (upper-cased) and returns the backend JSON unchanged", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, PREVIEW));
    const client = await connect({ apiUrl: LOCAL, fetch });
    const result = await call(client, "preview_stock_split", { ...SPLIT_ARGS, symbol: " zexa ", adjustedOptions: [ADJ] });
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual(PREVIEW);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.path).toBe("/api/stock-splits/preview");
    expect(requests[0]!.headers["x-account-id"]).toBe("2");
    expect(requests[0]!.body).toEqual({
      symbol: "ZEXA",
      effectiveDate: "2026-12-07",
      ratioOld: 8,
      ratioNew: 1,
      optionAdjustments: [{ expirationDate: "2027-01-15", strike: "5", optionType: "CALL", newSymbol: "ZEXA1" }],
    });
  });

  it("without adjustedOptions sends none, and a backend rejection comes back verbatim", async () => {
    const message = "生效日不能晚于今天（2026-12-08）";
    const { fetch, requests } = fakeFetch((req) =>
      backendError(400, "VALIDATION_ERROR", "Request validation failed", req.path, [{ field: "effectiveDate", message }]),
    );
    const result = await call(await connect({ apiUrl: LOCAL, fetch }), "preview_stock_split", { ...SPLIT_ARGS, effectiveDate: "2026-12-09" });
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 400, code: "VALIDATION_ERROR", details: [{ field: "effectiveDate", message }] });
    expect(requests[0]!.body).not.toHaveProperty("optionAdjustments");
  });
});

describe("record_stock_split (acceptance 2, 4, 5, 6)", () => {
  const SAVED = { id: 4, type: "SPLIT", symbol: "ZEXA", split: { ...PREVIEW, fraction: { ...PREVIEW.fraction, status: "PENDING" } } };

  it("checks SPLIT records of the symbol, then POSTs the split with note and adjustments and returns the backend record", async () => {
    const { client, requests } = await backend(() => json(201, SAVED));
    const result = await call(client, "record_stock_split", { ...SPLIT_ARGS, adjustedOptions: [ADJ], note: "券商公告" });
    expect(result.isError).toBeFalsy();
    expect(parsed(result)).toEqual(SAVED);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /api/stock-trades", "POST /api/stock-splits"]);
    expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({ symbol: "ZEXA", type: "SPLIT", page: "1", size: "100" });
    expect(requests[1]!.body).toEqual({
      symbol: "ZEXA",
      effectiveDate: "2026-12-07",
      ratioOld: 8,
      ratioNew: 1,
      note: "券商公告",
      optionAdjustments: [{ expirationDate: "2027-01-15", strike: "5", optionType: "CALL", newSymbol: "ZEXA1" }],
    });
  });

  it("5: the backend's 422 for missing adjustments comes back verbatim", async () => {
    const message = "请填写 ZEXA 2027-01-15 5C 调整后的代码";
    const { client } = await backend((req) => backendError(422, "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED", message, req.path));
    expect(parsed(await call(client, ...SPLIT))).toMatchObject({ httpStatus: 422, code: "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED", message });
  });

  it("6: the same ratio with another effective date is a suspected duplicate: existing id and date, nothing written", async () => {
    const { client, requests } = await backend(
      () => json(201, SAVED),
      () => page([splitRecord(9, "2026-11-02", 1, 2), splitRecord(4, "2026-12-07", 8, 1)]),
    );
    const result = await call(client, "record_stock_split", { ...SPLIT_ARGS, effectiveDate: "2026-12-08" });
    expect(result.isError).toBe(true);
    const body = parsed(result) as Record<string, unknown>;
    expect(body).toMatchObject({
      code: "DUPLICATE_SUSPECTED",
      existingTradeIds: [4],
      existingTrades: [
        { id: 4, symbol: "ZEXA", effectiveDate: "2026-12-07", ratioOld: 8, ratioNew: 1, ratioLabel: "合股 8 : 1", tradedAtLocal: "2026-12-07T09:30:00" },
      ],
    });
    expect(Object.keys((body["existingTrades"] as Record<string, unknown>[])[0]!).sort()).toEqual(
      ["effectiveDate", "id", "ratioLabel", "ratioNew", "ratioOld", "symbol", "tradedAtLocal"],
    );
    expect(body["message"]).toContain("记录 id 4");
    expect(body["message"]).toContain("生效日 2026-12-07");
    expect(body["message"]).toContain("allowDuplicate: true");
    expect(writes(requests)).toHaveLength(0);
  });

  it("6: allowDuplicate: true skips the check; another ratio is not a duplicate", async () => {
    const existing = () => page([splitRecord(4, "2026-12-07", 8, 1)]);
    const first = await backend(() => json(201, SAVED), existing);
    expect((await call(first.client, "record_stock_split", { ...SPLIT_ARGS, allowDuplicate: true })).isError).toBeFalsy();
    expect(first.requests.map((r) => r.method)).toEqual(["POST"]);

    const second = await backend(() => json(201, SAVED), existing);
    expect((await call(second.client, "record_stock_split", { ...SPLIT_ARGS, ratioOld: 1, ratioNew: 2 })).isError).toBeFalsy();
    expect(writes(second.requests)).toHaveLength(1);
  });

  it("checks every page of the list", async () => {
    const { client, requests } = await backend(
      () => json(201, SAVED),
      (req) => (req.url.searchParams.get("page") === "1" ? page([splitRecord(9, "2026-11-02", 1, 2)], 1, 2) : page([splitRecord(4, "2026-12-07", 8, 1)], 2, 2)),
    );
    expect(parsed(await call(client, ...SPLIT))).toMatchObject({ code: "DUPLICATE_SUSPECTED", existingTradeIds: [4] });
    expect(requests.map((r) => r.url.searchParams.get("page"))).toEqual(["1", "2"]);
  });

  it("7: a check that times out or fails with 500 writes nothing; a 4xx check falls through to the write", async () => {
    const timedOut = await hanging("GET");
    expect(text(await call(timedOut.client, ...SPLIT))).toContain("超时");
    expect(writes(timedOut.requests)).toHaveLength(0);

    const failed = await backend(() => json(201, SAVED), (req) => backendError(500, "INTERNAL_ERROR", "Internal server error", req.path));
    expect(parsed(await call(failed.client, ...SPLIT))).toMatchObject({ httpStatus: 500 });
    expect(writes(failed.requests)).toHaveLength(0);

    const rejected = await backend(() => json(201, SAVED), (req) => backendError(400, "VALIDATION_ERROR", "标的最多 10 个字符", req.path));
    expect((await call(rejected.client, ...SPLIT)).isError).toBeFalsy();
    expect(writes(rejected.requests)).toHaveLength(1);
  });
});

describe("record_fractional_cash (acceptance 3, 5)", () => {
  const CASH_RECORD = { id: 5, type: "FRACTION_CASH", fractionalShares: "0.5000", amount: "46.00", cashChange: "46.00", soldCost: "39.13", realizedPnl: "6.87", splitTradeId: 4 };

  it("POSTs to the split's fraction-cash without a duplicate check and returns the backend record", async () => {
    const { client, requests } = await backend(() => json(201, CASH_RECORD));
    const result = await call(client, "record_fractional_cash", { ...FRACTION_ARGS, note: "零股" });
    expect(parsed(result)).toEqual(CASH_RECORD);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["POST /api/stock-splits/4/fraction-cash"]);
    expect(requests[0]!.body).toEqual({ amount: "46.00", receivedDate: "2026-12-10", note: "零股" });
  });

  it.each([
    [422, "STOCK_SPLIT_FRACTION_ALREADY_SETTLED", "该零股已经入账"],
    [400, "VALIDATION_ERROR", "零股到账日期不能早于生效日（2026-12-07）"],
  ])("passes %s %s through verbatim", async (status, code, message) => {
    const { client } = await backend((req) => backendError(status, code, message, req.path));
    const result = await call(client, ...FRACTION);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: status, code, message });
  });
});

describe("set_adjusted_option_cash (acceptance 4)", () => {
  const ADJUSTED = { id: 1, symbol: "ZEXA1", deliverableCashPerContract: "22.50", deliverableCashPending: false, adjustmentLabel: "调整后（每张 12 股 + 现金 22.50）" };

  it("PUTs the deliverable cash and returns the adjusted contract", async () => {
    const { client, requests } = await backend(() => json(200, ADJUSTED));
    const result = await call(client, "set_adjusted_option_cash", { ...CASH_ARGS, symbol: "zexa1" });
    expect(parsed(result)).toEqual(ADJUSTED);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["PUT /api/adjusted-contracts/deliverable-cash"]);
    expect(requests[0]!.body).toEqual({
      symbol: "ZEXA1",
      expirationDate: "2027-01-15",
      strike: "5",
      optionType: "CALL",
      deliverableCashPerContract: "22.50",
    });
  });

  it("passes ADJUSTED_CONTRACT_NOT_FOUND through", async () => {
    const message = "该账户没有调整后合约 ZEXA 2027-01-15 5C";
    const { client } = await backend((req) => backendError(422, "ADJUSTED_CONTRACT_NOT_FOUND", message, req.path));
    expect(parsed(await call(client, "set_adjusted_option_cash", { ...CASH_ARGS, symbol: "ZEXA" }))).toMatchObject({
      httpStatus: 422,
      code: "ADJUSTED_CONTRACT_NOT_FOUND",
      message,
    });
  });
});

describe("no clear result (acceptance 7)", () => {
  it.each(WRITES)("%s: a write timeout says it may be recorded, and is sent once", async (tool, args, hint) => {
    const { client, requests } = await hanging(tool === "set_adjusted_option_cash" ? "PUT" : "POST");
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(`Option Manager 后端没有响应（http://localhost:8080 超时）。${hint}`);
    expect(writes(requests)).toHaveLength(1);
  });

  it.each(WRITES)("%s: a 500 says so too, and is sent once", async (tool, args, hint) => {
    const { client, requests } = await backend((req) => backendError(500, "INTERNAL_ERROR", "Internal server error", req.path));
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 500, code: "INTERNAL_ERROR" });
    expect(text(result)).toContain(hint);
    expect(writes(requests)).toHaveLength(1);
  });

  it("all four new tools return the Q286 message when the backend is not running", async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8080") });
    });
    const client = await connect({ apiUrl: undefined, fetch });
    for (const [tool, args] of [["preview_stock_split", SPLIT_ARGS], SPLIT, FRACTION, CASH] as const) {
      const result = await call(client, tool, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe(NOT_RUNNING);
    }
  });
});

describe("input schema (acceptance 8)", () => {
  it.each([
    ["record_fractional_cash", { ...FRACTION_ARGS, amount: 46 }, "金额请用字符串"],
    ["record_stock_split", { ...SPLIT_ARGS, ratioOld: "8" }, "ratioOld 请用整数"],
    ["preview_stock_split", { ...SPLIT_ARGS, ratioNew: 1.5 }, "ratioNew 请用整数"],
    ["record_stock_split", { ...SPLIT_ARGS, ratio: "8:1" }, "本工具没有这些参数：ratio"],
    ["record_stock_split", { ...SPLIT_ARGS, amount: "46.00" }, "本工具没有这些参数：amount"],
    ["preview_stock_split", { ...SPLIT_ARGS, note: "x" }, "本工具没有这些参数：note"],
    ["record_fractional_cash", { ...FRACTION_ARGS, allowDuplicate: true }, "本工具没有这些参数：allowDuplicate"],
    ["set_adjusted_option_cash", { ...CASH_ARGS, cashPerContract: 22.5 }, "金额请用字符串"],
    ["set_adjusted_option_cash", { ...CASH_ARGS, cashPerContract: null }, "金额请用字符串"],
    ["record_stock_split", { ...SPLIT_ARGS, adjustedOptions: [{ ...ADJ, strike: 5 }] }, "行权价请用字符串"],
    ["record_stock_split", { ...SPLIT_ARGS, adjustedOptions: [{ ...ADJ, contracts: 1 }] }, "本工具没有这些参数：contracts"],
    ["record_stock_split", { ...SPLIT_ARGS, accountId: "ALL" }, "accountId"],
  ])("%s rejects %j without sending a request", async (tool, args, message) => {
    const { fetch, requests } = fakeFetch(() => json(201, {}));
    const result = await call(await connect({ apiUrl: LOCAL, fetch }), tool, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(requests).toHaveLength(0);
  });
});

describe("list tools (rules 6, 7)", () => {
  it("list_stock_positions passes pending fractions and lot split adjustments through", async () => {
    const pending = [{ splitTradeId: 4, effectiveDate: "2026-12-07", ratioLabel: "合股 8 : 1", fractionalShares: "0.5000", cost: "39.13" }];
    const adjustments = [{ splitTradeId: 4, effectiveDate: "2026-12-07", ratioLabel: "合股 8 : 1", sharesBefore: 90, sharesAfter: 11 }];
    const { fetch } = fakeFetch(() =>
      json(200, {
        positions: [
          {
            symbol: "ZEXA", shares: 15, coveredShares: 0, availableShares: 15, totalCost: "1132.87", averageCost: "75.5247",
            marketValue: "1350.00", pendingFractionalShares: "0.5000", pendingFractions: pending,
            lots: [{ tradeId: 1, type: "TRANSFER_IN", originalShares: 100, remainingShares: 11, costPerShare: "78.2609", splitAdjustments: adjustments }],
          },
        ],
      }),
    );
    const rows = parsed(await call(await connect({ apiUrl: LOCAL, fetch }), "list_stock_positions", { accountId: 2 })) as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ shares: 15, pendingFractionalShares: "0.5000", pendingFractions: pending });
    expect(rows[0]).not.toHaveProperty("marketValue");
    expect(rows[0]!["lots"]).toEqual([{ tradeId: 1, type: "TRANSFER_IN", originalShares: 100, remainingShares: 11, splitAdjustments: adjustments }]);
  });

  it("list_option_positions passes the adjusted-contract fields through and matches the symbol filter on the deliverable", async () => {
    const adjusted = {
      symbol: "ZEXA1", contractLabel: "ZEXA1 2027-01-15 5 C", direction: "SHORT", contracts: 1, openingNetTotal: "13.80",
      averageNetPerContract: "13.80", adjusted: true, adjustedContractId: 1, adjustmentLabel: "调整后（每张 12 股 + 现金）",
      deliverableSymbol: "ZEXA", deliverableSharesPerContract: 12, deliverableCashPerContract: null, deliverableCashPending: true,
      splitRatioLabel: "合股 8 : 1", splitEffectiveDate: "2026-12-07", valuationSource: "DELIVERABLE", valuationLabel: "按交割物估值、交割现金未定",
      deliverableValuePerContract: "0.00", greeks: { status: "NOT_APPLICABLE" },
      lots: [{ tradeId: 3, action: "SPLIT_OPEN", tradedAtLocal: "2026-11-25T10:00:00", remainingContracts: 1, remainingNetAmount: "13.80", remainingFrozen: "0.00", closeDefault: true, note: null, carriedFrom: { tradeId: 1, action: "STO" }, marketValue: "0.00" }],
    };
    const other = { symbol: "QRTV", contractLabel: "QRTV 2026-12-18 50 P", deliverableSymbol: null, adjusted: false, lots: [] };
    const { fetch } = fakeFetch(() => json(200, { positions: [adjusted, other] }));
    const rows = parsed(await call(await connect({ apiUrl: LOCAL, fetch }), "list_option_positions", { accountId: 2, symbol: "zexa" })) as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    const { greeks: _g, deliverableValuePerContract: _d, lots: _l, ...expected } = adjusted;
    expect(rows[0]).toEqual({
      ...expected,
      lots: [{ tradeId: 3, action: "SPLIT_OPEN", tradedAtLocal: "2026-11-25T10:00:00", remainingContracts: 1, remainingNetAmount: "13.80", remainingFrozen: "0.00", closeDefault: true, note: null, carriedFrom: { tradeId: 1, action: "STO" } }],
    });
  });
});
