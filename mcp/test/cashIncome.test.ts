import { describe, expect, it } from "vitest";
import { INCOME_MAY_BE_RECORDED } from "../src/cashIncome.js";
import { backendError, call, connect, fakeFetch, json, parsed, text, type Handler, type RecordedRequest } from "./helpers.js";

// FEAT-070 场景 J（现在 2026-12-29 10:05 美东）：账户 1 测试甲、2 测试乙；标的均为虚构
const LOCAL = "http://localhost:8080";
const NOT_RUNNING = "Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd";
const TOOL = "record_cash_income";
const LEDGER = "/api/cash/ledger";
const TRANSFERS = "/api/cash/transfers";

const ARGS = { accountId: 1, type: "DIVIDEND", amount: "20.00", receivedAtLocal: "2026-12-28T09:30", symbol: "zexa" };
const SAVED = {
  id: 11,
  type: "DIVIDEND",
  symbol: "ZEXA",
  amount: "20.00",
  occurredAt: "2026-12-28T14:30:00Z",
  occurredAtLocal: "2026-12-28T09:30:00",
  remark: null,
  ledgerEntryId: 16,
  createdAt: "2026-12-29T15:05:00Z",
};

/** 一行资金流水；流水 id 故意与 sourceId 不同 */
function row(sourceId: number, sourceType: string, symbol: string | null, amount: string, occurredAtLocal: string) {
  return { accountId: 1, id: sourceId + 1000, sourceId, sourceType, symbol, amount, occurredAtLocal, remark: null, balanceAfter: "1.00", hasAuditLog: false };
}
const ROW_11 = row(11, "DIVIDEND", "ZEXA", "20.00", "2026-12-28T09:30:00");

type Row = Record<string, unknown>;
const page = (items: unknown[], totalPages = 1) =>
  json(200, { items, page: 1, size: 100, totalItems: items.length, totalPages });

/** pages：流水的各页（倒序） */
async function run(args: Record<string, unknown>, pages: Row[][] = [[]], write: Handler = () => json(201, SAVED), list?: Handler) {
  const { fetch, requests } = fakeFetch((req) => {
    if (req.method !== "GET") return write(req);
    return list ? list(req) : page(pages[Number(req.url.searchParams.get("page")) - 1] ?? [], pages.length);
  });
  const result = await call(await connect({ apiUrl: LOCAL, fetch }), TOOL, args);
  return { result, requests, writes: requests.filter((r) => r.method !== "GET") };
}

const DUPLICATE = { code: "DUPLICATE_SUSPECTED" };

async function expectDuplicate(args: Record<string, unknown>, rows: Row[], ids: number[]) {
  const { result, writes } = await run(args, [rows]);
  expect(result.isError).toBe(true);
  expect(parsed(result)).toMatchObject({ ...DUPLICATE, existingTradeIds: ids });
  expect(writes).toHaveLength(0);
}

async function expectRecorded(args: Record<string, unknown>, rows: Row[]) {
  const { result, writes } = await run(args, [rows]);
  expect(result.isError).toBeFalsy();
  expect(writes).toHaveLength(1);
}

describe("the tool (rules 7–10)", () => {
  async function tool() {
    const { tools } = await (await connect({ apiUrl: LOCAL, fetch: fakeFetch(() => json(200, [])).fetch })).listTools();
    return tools.find((t) => t.name === TOOL)!;
  }

  it("parameters, required fields and annotations", async () => {
    const { inputSchema, annotations } = await tool();
    expect(Object.keys(inputSchema.properties ?? {})).toEqual([
      "accountId", "type", "amount", "receivedAtLocal", "symbol", "note", "allowDuplicate",
    ]);
    expect([...(inputSchema.required ?? [])].sort()).toEqual(["accountId", "amount", "receivedAtLocal", "type"]);
    expect(annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  });

  it("the description carries rules 8 and 10 and is shorter than 2048 characters", async () => {
    const description = (await tool()).description ?? "";
    for (const phrase of [
      "不下任何真实订单",
      "复述账户、类型、标的、金额、到账时间，用户确认后再调用",
      "先问一次，不想填可以省略",
      "正数，用字符串",
      "填到账日，不是除息日",
      "当天 09:30（今天还没到 09:30 就填当前时间），并在复述里说明",
      "（如 ZEXA），不填调整后期权的代码（如 ZEXA1）",
      "预扣税、付给券商的利息、入金、出金、费用，请用户到网页资金页记录",
      "零股现金用 record_fractional_cash",
      "DUPLICATE_SUSPECTED",
      "allowDuplicate: true",
      "用同样的参数再调一次，不加 allowDuplicate，由防重复检查判断",
      "不能修改或删除，只能请用户到网页资金页处理",
      "list_accounts",
    ]) {
      expect(description, phrase).toContain(phrase);
    }
    expect(description.length).toBeLessThan(2048);
  });
});

describe("recording (acceptance 6)", () => {
  it("checks the ledger of the account, then posts once and returns the backend's record", async () => {
    const { result, requests } = await run({ ...ARGS, note: "测试" });
    expect(parsed(result)).toEqual(SAVED);
    expect(requests.map((r) => `${r.method} ${r.path}${r.url.search} ${r.headers["x-account-id"]}`)).toEqual([
      `GET ${LEDGER}?page=1&size=100 1`,
      `POST ${TRANSFERS} 1`,
    ]);
    expect(requests[1]!.body).toEqual({
      type: "DIVIDEND", amount: "20.00", occurredAtLocal: "2026-12-28T09:30", symbol: "zexa", remark: "测试",
    });
  });

  it("symbol, note and allowDuplicate are not sent when absent", async () => {
    const { writes } = await run({ accountId: 2, type: "INTEREST", amount: "1.80", receivedAtLocal: "2026-12-22T10:00" });
    expect(writes[0]!.body).toEqual({ type: "INTEREST", amount: "1.80", occurredAtLocal: "2026-12-22T10:00" });
  });
});

describe("duplicates (acceptance 7)", () => {
  it("same day at another time: refused with the id of the cash record, nothing written", async () => {
    const { result, writes } = await run({ ...ARGS, receivedAtLocal: "2026-12-28T15:00" }, [[ROW_11]]);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toEqual({
      code: "DUPLICATE_SUSPECTED",
      message:
        "疑似重复录入：本账户已有同一天、同金额的记录（资金记录 id 11：2026-12-28T09:30:00 股息 ZEXA 20.00），本次没有录入。" +
        "请先向用户确认；如果确实是另一笔，加参数 allowDuplicate: true 再调用。",
      existingTradeIds: [11],
      existingTrades: [
        { id: 11, type: "DIVIDEND", symbol: "ZEXA", amount: "20.00", occurredAtLocal: "2026-12-28T09:30:00", note: null },
      ],
    });
    expect(writes).toHaveLength(0);
  });

  it("symbols: unknown on either side is a duplicate, two different ones are not", async () => {
    const { symbol: _symbol, ...withoutSymbol } = ARGS;
    await expectDuplicate(withoutSymbol, [ROW_11], [11]);
    await expectDuplicate({ ...ARGS, symbol: "  " }, [ROW_11], [11]);
    await expectDuplicate({ ...ARGS, symbol: " zexa " }, [ROW_11], [11]);
    await expectDuplicate(ARGS, [{ ...ROW_11, symbol: null }], [11]);
    await expectRecorded({ ...ARGS, symbol: "QRTV" }, [ROW_11]);
  });

  it("a deposit of that day and amount counts for both types, with the hint to change its type", async () => {
    const deposit = row(8, "DEPOSIT", null, "2000.00", "2026-12-14T09:00:00");
    const args = { accountId: 2, type: "INTEREST", amount: "2000.00", receivedAtLocal: "2026-12-14T10:00" };
    const { result, writes } = await run(args, [[deposit]]);
    const failure = parsed(result) as { message: string };
    expect(failure).toMatchObject({ ...DUPLICATE, existingTradeIds: [8], existingTrades: [{ type: "DEPOSIT" }] });
    expect(failure.message).toContain("（资金记录 id 8：2026-12-14T09:00:00 入金 2000.00）");
    expect(failure.message).toMatch(/其中有入金：可能已按入金记录，请到资金页把类型改成股息或利息。$/);
    expect(writes).toHaveLength(0);
    await expectDuplicate({ ...args, type: "DIVIDEND", symbol: "ZEXA" }, [deposit], [8]);

    const allowed = await run({ ...args, allowDuplicate: true }, [[deposit]]);
    expect(allowed.requests.map((r) => r.method)).toEqual(["POST"]);
    expect(allowed.writes[0]!.body).not.toHaveProperty("allowDuplicate");
  });

  it("amounts are compared as numbers", async () => {
    await expectDuplicate({ ...ARGS, amount: "20" }, [ROW_11], [11]);
    await expectRecorded({ ...ARGS, amount: "20.01" }, [ROW_11]);
  });

  it.each([
    ["another day", { ...ROW_11, occurredAtLocal: "2026-12-27T23:59:00" }],
    ["the other income type", { ...ROW_11, sourceType: "INTEREST", symbol: null }],
    ["a stock sale", { ...ROW_11, sourceType: "STOCK_TRADE", symbol: null }],
    ["an option trade", { ...ROW_11, sourceType: "OPTION_TRADE", symbol: null }],
    ["a withdrawal", { ...ROW_11, sourceType: "WITHDRAWAL", symbol: null, amount: "-20.00" }],
    ["a fee", { ...ROW_11, sourceType: "FEE", symbol: null, amount: "-20.00" }],
  ])("%s is not a duplicate", async (_name, other) => {
    await expectRecorded(ARGS, [other]);
  });

  it("several: all are listed in ledger order, a row read twice only once", async () => {
    const other = row(9, "DIVIDEND", null, "20.00", "2026-12-28T08:00:00");
    const { result } = await run(ARGS, [[ROW_11], [ROW_11, other]]);
    expect(parsed(result)).toMatchObject({ existingTradeIds: [11, 9] });
    expect(text(result)).toContain("资金记录 id 11、9：");
  });
});

describe("reading the ledger", () => {
  const later = row(20, "FEE", null, "-1.00", "2026-12-29T09:00:00");
  const earlier = row(1, "DEPOSIT", null, "20.00", "2026-12-14T08:00:00");
  const ledgerPages = (requests: RecordedRequest[]) => requests.filter((r) => r.path === LEDGER).length;

  it("stops after the page that ends before the day", async () => {
    const { requests, writes } = await run(ARGS, [[later], [later, earlier], [ROW_11]]);
    expect(ledgerPages(requests)).toBe(2);
    expect(writes).toHaveLength(1);
  });

  it("goes on while a page ends on that day", async () => {
    const sameDay = row(12, "FEE", null, "-1.00", "2026-12-28T10:00:00");
    const { result, requests } = await run(ARGS, [[later, sameDay], [ROW_11, earlier], [earlier]]);
    expect(parsed(result)).toMatchObject({ existingTradeIds: [11] });
    expect(ledgerPages(requests)).toBe(2);
  });

  it.each([
    ["500", () => backendError(500, "INTERNAL_ERROR", "Internal server error", LEDGER), "INTERNAL_ERROR"],
    ["no items", () => json(200, { totalPages: 1 }), "结构不符合约定"],
    ["rows without symbol (older backend)", () => page([{ ...ROW_11, symbol: undefined }]), "结构不符合约定"],
    ["rows without occurredAtLocal", () => page([{ ...ROW_11, occurredAtLocal: undefined }]), "结构不符合约定"],
    ["not JSON", () => new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } }), "不是 JSON"],
    ["unreachable", () => { throw new TypeError("fetch failed"); }, NOT_RUNNING],
  ] as [string, Handler, string][])("not finished (%s): nothing is written", async (_name, list, message) => {
    const { result, writes } = await run(ARGS, [], undefined, list);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(text(result)).not.toContain("可能已经记入");
    expect(writes).toHaveLength(0);
  });
});

describe("refusals (acceptance 8)", () => {
  it.each([
    [{ ...ARGS, amount: 20 }, "金额请用字符串（如 \"120.35\"），不要用数字"],
    [{ ...ARGS, type: "DEPOSIT" }, "type 只能是 DIVIDEND（股息）或 INTEREST（利息）"],
    [{ ...ARGS, tradedAtLocal: "2026-12-28T09:30" }, "本工具没有这些参数：tradedAtLocal"],
    [{ ...ARGS, accountId: "ALL" }, "accountId 必须是整数账户 id"],
    [{ accountId: 1, type: "DIVIDEND", amount: "20.00" }, "receivedAtLocal"],
  ])("invalid parameters are refused without a request: %j", async (args, message) => {
    const { result, requests } = await run(args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(requests).toHaveLength(0);
  });

  const invalid = (field: string, message: string): Handler => () =>
    backendError(400, "VALIDATION_ERROR", "Validation failed", TRANSFERS, [{ field, message }]);

  it.each([
    ["interest with a symbol", { ...ARGS, type: "INTEREST" }, invalid("symbol", "只有股息可以填标的"), 0],
    ["a negative amount", { ...ARGS, amount: "-1.00" }, invalid("amount", "金额必须大于 0"), 0],
    ["a bad time", { ...ARGS, receivedAtLocal: "2026-12-28" }, invalid("occurredAtLocal", "时间格式不对"), 0],
    ["a future time", { ...ARGS, receivedAtLocal: "2026-12-29T10:06" }, invalid("occurredAtLocal", "时间不能晚于当前时间"), 1],
  ])("%s: the backend's own error", async (_name, args, write, checks) => {
    const { result, requests } = await run(args, [[]], write);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 400, code: "VALIDATION_ERROR", details: [{}] });
    expect(text(result)).not.toContain("可能已经记入");
    expect(requests.filter((r) => r.method === "GET")).toHaveLength(checks);
  });

  it("an unknown account: 404 from the backend", async () => {
    const notFound: Handler = (r) => backendError(404, "ACCOUNT_NOT_FOUND", "Account 999 not found", r.path);
    const { result, writes } = await run({ ...ARGS, accountId: 999 }, [], notFound, notFound);
    expect(parsed(result)).toMatchObject({ httpStatus: 404, code: "ACCOUNT_NOT_FOUND" });
    expect(writes).toHaveLength(1);
  });
});

describe("the write has no clear result (rule 10)", () => {
  it.each([
    ["5xx", () => backendError(500, "INTERNAL_ERROR", "Internal server error", TRANSFERS)],
    ["not JSON", () => new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } })],
    ["connection lost", () => { throw new TypeError("fetch failed", { cause: new Error("read ECONNRESET") }); }],
    ["timeout", () => { throw new DOMException("timed out", "TimeoutError"); }],
  ] as [string, Handler][])("%s: says to call again without allowDuplicate; not retried", async (_name, write) => {
    const { result, writes } = await run(ARGS, [[]], write);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(INCOME_MAY_BE_RECORDED);
    expect(text(result)).toContain("用同样的参数再调一次（不加 allowDuplicate）");
    expect(text(result)).not.toContain("不要直接重试");
    expect(writes).toHaveLength(1);
  });

  it("connection refused: certainly not recorded", async () => {
    const { result } = await run(ARGS, [[]], () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8080") });
    });
    expect(text(result)).toBe(NOT_RUNNING);
  });
});
