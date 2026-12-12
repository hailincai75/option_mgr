import { describe, expect, it } from "vitest";
import { MAY_BE_RECORDED } from "../src/optionEvents.js";
import { backendError, call, connect, emptyTradePage, fakeFetch, json, parsed, text, type Handler, type RecordedRequest } from "./helpers.js";

// 场景 S（FEAT-058）：账户 2 小账户；QRTV、IXQZ 为虚构标的
const LOCAL = "http://localhost:8080";
const NOT_RUNNING = "Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd";

const P50 = { symbol: "QRTV", expirationDate: "2026-12-18", strike: "50", optionType: "PUT" };
const P40 = { ...P50, strike: "40" };
const C60 = { ...P50, strike: "60", optionType: "CALL" };
const C25 = { ...P50, symbol: "IXQZ", strike: "25", optionType: "CALL" };

const ASSIGN_ARGS = { accountId: 2, ...P50, contracts: 3, assignmentDate: "2026-12-18" };
const EXERCISE_ARGS = { accountId: 2, ...C60, contracts: 1, exerciseDate: "2026-12-18" };
const EXPIRE_ARGS = { accountId: 2, positions: [{ ...P40, contracts: 1 }, { ...C60, contracts: 1 }] };

const ASSIGN = ["record_option_assignment", ASSIGN_ARGS] as const;
const EXERCISE = ["record_option_exercise", EXERCISE_ARGS] as const;
const EXPIRE = ["record_option_expiration", EXPIRE_ARGS] as const;
const STOCK_EVENTS = [ASSIGN, EXERCISE] as const;
const ALL = [ASSIGN, EXERCISE, EXPIRE] as const;

const G1 = {
  accountId: 2,
  accountName: "小账户",
  id: 6,
  ...P50,
  action: "ASG",
  contracts: 3,
  netAmount: "0.00",
  tradedAtLocal: "2026-12-16T16:00:00",
  cashChange: "-15000.00",
  frozenChange: "-15000.00",
  contractLabel: "QRTV 2026-12-18 50 P",
  realizedPnl: "0.00",
  assignment: { assignmentDate: "2026-12-16", assignmentFee: "0.00", premium: "370.00", shares: 300, stockCost: "14630.00", stockCostPerShare: "48.7667" },
  exercise: null,
};
const X1 = {
  ...G1,
  id: 7,
  ...C60,
  action: "EXR",
  contracts: 1,
  contractLabel: "QRTV 2026-12-18 60 C",
  assignment: null,
  exercise: { exerciseDate: "2026-12-16", exerciseFee: "0.00", shares: 100, stockCost: "6075.00" },
};

function page(items: unknown[], pageNo = 1, totalPages = 1) {
  return json(200, { items, page: pageNo, size: 100, totalItems: items.length, totalPages });
}

const writes = (requests: RecordedRequest[]) => requests.filter((r) => r.method === "POST");

/** 查重返回 list，写入交给 write */
async function backend(write: Handler, list: Handler = () => emptyTradePage(), timeoutMs?: number) {
  const { fetch, requests } = fakeFetch((req) => (req.method === "GET" ? list(req) : write(req)));
  return { client: await connect({ apiUrl: LOCAL, fetch, ...(timeoutMs === undefined ? {} : { timeoutMs }) }), requests };
}

/** 一直不返回，直到客户端超时中止（fakeFetch 不给 handler 看 signal，所以自己写 fetch） */
async function hanging(method: "GET" | "POST") {
  const { fetch: answer, requests } = fakeFetch(() => emptyTradePage());
  const client = await connect({
    apiUrl: LOCAL,
    timeoutMs: 20,
    fetch: async (input, init) => {
      const response = await answer(input, init);
      if (init?.method !== method) return response;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    },
  });
  return { client, requests };
}

describe("tools/list (acceptance 9)", () => {
  async function tools() {
    const client = await connect({ apiUrl: LOCAL, fetch: fakeFetch(() => json(200, [])).fetch });
    return Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t]));
  }

  it("each tool has only its own parameters", async () => {
    const byName = await tools();
    const params = (name: string) => Object.keys(byName[name]!.inputSchema.properties ?? {}).sort();
    const required = (name: string) => [...(byName[name]!.inputSchema.required ?? [])].sort();
    const contract = ["accountId", "contracts", "expirationDate", "optionType", "strike", "symbol"];

    expect(required("record_option_assignment")).toEqual([...contract, "assignmentDate"].sort());
    expect(params("record_option_assignment")).toEqual(
      [...contract, "allowDuplicate", "assignmentDate", "assignmentFee", "note", "selectedLots"].sort(),
    );
    expect(required("record_option_exercise")).toEqual([...contract, "exerciseDate"].sort());
    expect(params("record_option_exercise")).toEqual(
      [...contract, "allowDuplicate", "exerciseDate", "exerciseFee", "note", "selectedLots"].sort(),
    );
    expect(params("record_option_expiration")).toEqual(["accountId", "positions"]);
    expect(required("record_option_expiration")).toEqual(["accountId", "positions"]);
    const positions = byName["record_option_expiration"]!.inputSchema.properties!["positions"] as {
      items: { required: string[]; properties: object };
    };
    expect(Object.keys(positions.items.properties).sort()).toEqual(contract.filter((f) => f !== "accountId"));
    expect([...positions.items.required].sort()).toEqual(contract.filter((f) => f !== "accountId"));
  });

  const SHARED: [string, string][] = [
    ["a", "只有用户明确说了（或给出券商记录）是被指派、行权还是作废，才能调用"],
    ["a", "不得根据行情、行权价或「已到期」自行推断"],
    ["a", "用户只说「到期了」时，先问"],
    ["a", "看起来是实值却要记作废时，先请用户再核对券商"],
    ["b", "到期当晚券商可能还没出结果"],
    ["b", "空头实值期权到期通常会被指派，多头实值期权到期通常会被自动行权，都不是作废"],
    ["c", "三种记录都不能修改，本 MCP 也不能删除；记错只能请用户到网页交易列表删除后重记"],
    ["d", "空头被对方行权 = 被指派（record_option_assignment）"],
    ["d", "多头自己行权（含自动行权）= 行权（record_option_exercise）"],
    ["d", "没有任何股票交割 = 作废（record_option_expiration）"],
    ["d", "在市场上买回 / 卖出是平仓，用 record_option_close"],
    ["g", "先调 list_option_positions"],
    ["g", "反过来作废会清掉全部"],
    ["j", "用户确认后再调用"],
    ["k", "现金变化 cashChange"],
    ["k", "（负数 = 释放）"],
    ["rule 7", MAY_BE_RECORDED],
    ["record only", "不连接券商、不下任何真实订单"],
  ];
  const stockEvent = (label: string, fee: string, receive: string, deliver: string, choices: string, date: string, feeField: string) =>
    [
      ["e", `${receive} ${label}得到股票，${deliver} ${label}交出股票，都由本记录自动生成`],
      ["e", "不要再用 record_stock_buy / record_stock_sell / record_stock_transfer_in 录一次"],
      ["f", `${date} 填实际${label}的美东日期，不是券商入账或交收的日期`],
      ["f", "到期时发生的填到期日（周五到期、周末或周一才看到，仍填周五）"],
      ["g", `从 ${choices} 中选`],
      ["g", `同一合约一部分${label}、其余作废时，先记${label}，再记作废`],
      ["h", `券商收了${fee}才填 ${feeField}；没有就省略（按 0.00）。不知道时先问`],
      ["i", `只有 ${deliver} ${label}可带 selectedLots`],
      ["i", "该标的有多个批次时，先用 list_stock_positions 列给用户，问用哪个批次；用户说默认就不传"],
      ["j", `复述账户、类型（${label}）、合约、张数、日期、费用，以及将买入 / 交出的股数和批次`],
      ["k", "realizedPnl 是该期权的已实现盈亏（被覆盖开仓批次的开仓净额之和，含手续费）"],
      ["k", "权利金不计入股票成本或卖出实收，股票成本 = 行权价 × 股数 + 费用，卖出实收 = 行权价 × 股数 − 费用"],
      ["k", "股数 shares、成本 stockCost、每股成本 stockCostPerShare"],
      ["k", "实收 proceeds、成本 soldCost、股票已实现 stockRealizedPnl、所用批次 soldLots 和 lotMode"],
      ["duplicates", "DUPLICATE_SUSPECTED"],
      ["duplicates", "allowDuplicate: true"],
    ] as [string, string][];

  it.each([
    ["record_option_assignment", stockEvent("被指派", "指派费", "put", "call", "assignChoices", "assignmentDate", "assignmentFee")],
    ["record_option_exercise", stockEvent("行权", "行权费", "call", "put", "exerciseChoices", "exerciseDate", "exerciseFee")],
    [
      "record_option_expiration",
      [
        ["e", "作废不产生股票和现金"],
        ["f", "固定记在到期日美东 16:00；到期日美东 17:30 起才能记"],
        ["g", "contracts 填该持仓的 expiryContracts"],
        ["g", "先记被指派 / 行权，再记作废"],
        ["j", "逐个列出持仓"],
        ["k", "每个持仓的已实现盈亏 realizedPnl，以及合计 realizedPnlTotal"],
        ["k", "frozenChangeTotal"],
        ["k", "failures[]"],
      ] as [string, string][],
    ],
  ])("%s: the description carries every applicable rule 8 point", async (name, own) => {
    const description = (await tools())[name]!.description ?? "";
    for (const [point, phrase] of [...SHARED, ...own]) expect(description, `point ${point}`).toContain(phrase);
    // Claude Code 会截断更长的工具说明
    expect(description.length).toBeLessThanOrEqual(2048);
  });

  it("no description sends the user to the web page to record these events any more; the old tools point at the new ones", async () => {
    const byName = await tools();
    for (const [name, tool] of Object.entries(byName)) {
      expect(tool.description, name).not.toContain("本 MCP 没有这个工具");
      expect(tool.description, name).not.toMatch(/网页上?记录/);
    }
    for (const name of ["record_stock_buy", "record_stock_sell", "record_stock_transfer_in"]) {
      expect(byName[name]!.description).toContain("record_option_assignment（被指派）或 record_option_exercise（行权）");
    }
    expect(byName["record_option_close"]!.description).toContain("被指派、行权、作废不要用平仓记录，用对应的工具");
  });
});

describe("list_option_positions (acceptance 1)", () => {
  it("passes the recordable counts and dates through", async () => {
    const eventFields = {
      expiryPending: false,
      expirable: true,
      expiryContracts: 3,
      assignable: true,
      assignChoices: [{ contracts: 2, shares: 200 }, { contracts: 3, shares: 300 }],
      assignmentDateMax: "2026-12-18",
      exercisable: false,
      exerciseChoices: [],
      exerciseDateMax: null,
    };
    const { client } = await backend(
      () => json(500, {}),
      () => json(200, { positions: [{ ...P50, contracts: 3, ...eventFields, assignmentDateDefault: "2026-12-18", lots: [] }] }),
    );
    expect(parsed(await call(client, "list_option_positions", { accountId: 2 }))).toEqual([
      { ...P50, contracts: 3, ...eventFields, lots: [] },
    ]);
  });
});

describe("requests and results (acceptance 2-5)", () => {
  it("assignment: checks for duplicates by contract and type without a date, then posts exactly the given fields", async () => {
    const { client, requests } = await backend(() => json(201, G1));
    const result = await call(client, "record_option_assignment", ASSIGN_ARGS);
    expect(parsed(result)).toEqual(G1);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.path).toBe("/api/option-trades");
    expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({ ...P50, action: "ASG", page: "1", size: "100" });
    expect(requests[1]!.path).toBe("/api/option-trades/assignments");
    expect(requests[1]!.body).toEqual({ ...P50, contracts: 3, assignmentDate: "2026-12-18" });
    for (const r of requests) expect(r.headers["x-account-id"]).toBe("2");
  });

  it("assignment of a call passes the fee, the stock lots and the note unchanged", async () => {
    const { client, requests } = await backend(() => json(201, G1));
    const extra = { assignmentFee: "5.00", selectedLots: [{ tradeId: 2, shares: 100 }], note: "备注" };
    const args = { ...C25, contracts: 1, assignmentDate: "2026-12-18", ...extra };
    await call(client, "record_option_assignment", { accountId: 2, ...args });
    expect(writes(requests)[0]!.body).toEqual(args);
  });

  it("exercise", async () => {
    const { client, requests } = await backend(() => json(201, X1));
    const extra = { exerciseFee: "5.00", selectedLots: [{ tradeId: 2, shares: 100 }], note: "备注" };
    const result = await call(client, "record_option_exercise", { ...EXERCISE_ARGS, ...extra });
    expect(parsed(result)).toEqual(X1);
    expect(requests[0]!.url.searchParams.get("action")).toBe("EXR");
    expect(requests[0]!.url.searchParams.has("startDate")).toBe(false);
    expect(requests[1]!.path).toBe("/api/option-trades/exercises");
    expect(requests[1]!.body).toEqual({ ...C60, contracts: 1, exerciseDate: "2026-12-18", ...extra });
  });

  it.each([[[{ ...P40, contracts: 1 }]], [EXPIRE_ARGS.positions], [[]]])(
    "expiration always uses the batch endpoint, with no duplicate check: %j",
    async (positions) => {
      const response = { count: positions.length, realizedPnlTotal: "-30.00", frozenChangeTotal: "-4000.00", expirations: [] };
      const { client, requests } = await backend(() => json(201, response));
      expect(parsed(await call(client, "record_option_expiration", { accountId: 2, positions }))).toEqual(response);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.path).toBe("/api/option-trades/expirations/batch");
      expect(requests[0]!.headers["x-account-id"]).toBe("2");
      expect(requests[0]!.body).toEqual({ items: positions });
    },
  );
});

describe("backend rejections are passed through (acceptance 5, 6)", () => {
  it("the batch failures are kept", async () => {
    const body = {
      code: "BATCH_EXPIRATION_REJECTED",
      message: "有 1 个持仓不能作废，整批未保存",
      status: 422,
      details: [],
      failures: [{ index: 1, ...P50, code: "POSITION_CHANGED", message: "持仓已变化（当前 3 张），请刷新后重试" }],
    };
    const { client } = await backend(() => json(422, body));
    const result = await call(client, ...EXPIRE);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toEqual({ httpStatus: 422, ...body });
  });

  it.each(STOCK_EVENTS)("%s", async (tool, args) => {
    const message = "必须一次被指派整笔开仓：最早一笔是 2 张，可为 2 张或 3 张";
    const { client, requests } = await backend((req) => backendError(422, "CLOSE_NOT_WHOLE_LOTS", message, req.path));
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(parsed(result)).toMatchObject({ httpStatus: 422, code: "CLOSE_NOT_WHOLE_LOTS", message });
    expect(text(result)).not.toContain(MAY_BE_RECORDED);
    expect(writes(requests)).toHaveLength(1);
  });
});

describe("duplicate check (acceptance 7)", () => {
  it.each([
    ["record_option_assignment", ASSIGN_ARGS, G1, "交易 id 6：2026-12-16 被指派 3 张 QRTV 2026-12-18 50 P"],
    ["record_option_exercise", EXERCISE_ARGS, X1, "交易 id 7：2026-12-16 行权 1 张 QRTV 2026-12-18 60 C"],
  ] as const)("%s: another date, fee or lots is still a duplicate; allowDuplicate skips the check", async (tool, args, existing, summary) => {
    const { client, requests } = await backend(() => json(201, existing), () => page([existing]));
    const fee = tool === "record_option_assignment" ? { assignmentFee: "5.00" } : { exerciseFee: "5.00" };
    for (const extra of [{}, { ...fee, selectedLots: [{ tradeId: 2, shares: 100 }], allowDuplicate: false }]) {
      const result = await call(client, tool, { ...args, ...extra });
      expect(result.isError).toBe(true);
      expect(parsed(result)).toMatchObject({ code: "DUPLICATE_SUSPECTED", existingTradeIds: [existing.id], existingTrades: [existing] });
      expect(text(result)).toContain(summary);
    }
    expect(writes(requests)).toHaveLength(0);

    const before = requests.length;
    expect((await call(client, tool, { ...args, allowDuplicate: true })).isError).toBeFalsy();
    expect(requests.slice(before).map((r) => r.method)).toEqual(["POST"]);
    expect(requests.at(-1)!.body).not.toHaveProperty("allowDuplicate");
  });

  it("a different number of contracts is not a duplicate", async () => {
    const { client, requests } = await backend(() => json(201, G1), () => page([{ ...G1, contracts: 2 }]));
    expect((await call(client, ...ASSIGN)).isError).toBeFalsy();
    expect(writes(requests)).toHaveLength(1);
  });

  it("looks through every page", async () => {
    const pages = 25;
    const { client, requests } = await backend(
      () => json(201, G1),
      (req) => {
        const no = Number(req.url.searchParams.get("page"));
        return page([no === pages ? G1 : { ...G1, id: 100 + no, contracts: 1 }], no, pages);
      },
    );
    expect(parsed(await call(client, ...ASSIGN))).toMatchObject({ existingTradeIds: [6] });
    expect(requests).toHaveLength(pages);
    expect(writes(requests)).toHaveLength(0);
  });

  it.each(STOCK_EVENTS)("%s: a check rejected with 4xx is left to the write endpoint", async (tool, args) => {
    const { client, requests } = await backend(
      (req) => backendError(400, "BAD_REQUEST", "写接口的错误", req.path),
      (req) => backendError(400, "BAD_REQUEST", "查询的错误", req.path),
    );
    expect(parsed(await call(client, tool, { ...args, strike: "abc" }))).toMatchObject({ httpStatus: 400, message: "写接口的错误" });
    expect(requests.map((r) => r.method)).toEqual(["GET", "POST"]);
  });

  it("a blank contract field skips the check (the list would not filter by it)", async () => {
    const { client, requests } = await backend((req) => backendError(400, "VALIDATION_ERROR", "标的不能为空", req.path), () => page([G1]));
    expect(parsed(await call(client, "record_option_assignment", { ...ASSIGN_ARGS, symbol: " " }))).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(requests.map((r) => r.method)).toEqual(["POST"]);
  });
});

describe("no clear result (acceptance 8)", () => {
  it.each(ALL)("%s: a write timeout says it may be recorded, and is sent once", async (tool, args) => {
    const { client, requests } = await hanging("POST");
    const result = await call(client, tool, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(`Option Manager 后端没有响应（http://localhost:8080 超时）。${MAY_BE_RECORDED}`);
    expect(writes(requests)).toHaveLength(1);
  });

  it.each(ALL)("%s: 5xx, a lost connection and an unreadable answer say so too, and are sent once", async (tool, args) => {
    const reset = () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
    };
    const html = (status: number) => () => new Response("<html/>", { status, headers: { "Content-Type": "text/html" } });
    const error500: Handler = (req) => backendError(500, "INTERNAL_ERROR", "Internal server error", req.path);
    for (const write of [error500, reset, html(502), html(200)]) {
      const { client, requests } = await backend(write);
      const result = await call(client, tool, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(MAY_BE_RECORDED);
      expect(text(result)).not.toContain("请先运行 start.cmd");
      expect(writes(requests)).toHaveLength(1);
      if (write === error500) expect(parsed(result)).toMatchObject({ httpStatus: 500, code: "INTERNAL_ERROR" });
    }
  });

  it.each(STOCK_EVENTS)("%s: nothing is written when the duplicate check times out or fails", async (tool, args) => {
    const slow = await hanging("GET");
    expect((await call(slow.client, tool, args)).isError).toBe(true);
    expect(slow.requests.map((r) => r.method)).toEqual(["GET"]);

    for (const list of [
      () => backendError(500, "INTERNAL_ERROR", "Internal server error", "/api/option-trades"),
      () => json(200, { unexpected: true }),
    ]) {
      const { client, requests } = await backend(() => json(201, G1), list);
      const result = await call(client, tool, args);
      expect(result.isError).toBe(true);
      expect(text(result)).not.toContain(MAY_BE_RECORDED);
      expect(requests.map((r) => r.method)).toEqual(["GET"]);
    }
  });

  it.each(ALL)("%s: the Q286 message when the backend is not running (also when it stops after the check)", async (tool, args) => {
    const refused = () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }) });
    };
    for (const list of [refused, () => emptyTradePage()]) {
      const { client } = await backend(refused, list);
      const result = await call(client, tool, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe(NOT_RUNNING);
    }
  });

  it("a real refused connection is recognised as not sent", async () => {
    // 端口 59999 预期没有服务；用 Node 真实的 fetch 验证错误结构
    const client = await connect({ apiUrl: "http://localhost:59999" });
    expect(text(await call(client, ...EXPIRE))).toBe(NOT_RUNNING.replace("8080", "59999"));
  });

  it("refuses a non-local address without sending a request (Q292)", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, {}));
    const client = await connect({ apiUrl: "https://example.com", fetch });
    for (const [tool, args] of ALL) expect(text(await call(client, tool, args))).toContain("OPTIONMGR_API_URL");
    expect(requests).toHaveLength(0);
  });
});

describe("input schema (acceptance 9)", () => {
  it.each([
    ["record_option_assignment", { ...ASSIGN_ARGS, assignmentFee: 5 }, "金额请用字符串"],
    ["record_option_exercise", { ...EXERCISE_ARGS, exerciseFee: 5 }, "金额请用字符串"],
    ["record_option_assignment", { ...ASSIGN_ARGS, lotTradeIds: [1] }, "本工具没有这些参数：lotTradeIds"],
    ["record_option_exercise", { ...EXERCISE_ARGS, assignmentDate: "2026-12-18" }, "本工具没有这些参数：assignmentDate"],
    ["record_option_expiration", { ...EXPIRE_ARGS, note: "x" }, "本工具没有这些参数：note"],
    ["record_option_expiration", { ...EXPIRE_ARGS, allowDuplicate: true }, "本工具没有这些参数：allowDuplicate"],
    ["record_option_expiration", { accountId: 2, positions: [{ ...P40, contracts: 1, note: "x" }] }, "本工具没有这些参数：note"],
    ["record_option_expiration", { accountId: 2, positions: [{ ...P40, strike: 40, contracts: 1 }] }, "行权价请用字符串"],
    ["record_option_expiration", { accountId: 2 }, "positions 请用数组"],
    ["record_option_assignment", { ...ASSIGN_ARGS, strike: 50 }, "行权价请用字符串"],
    ["record_option_assignment", { ...ASSIGN_ARGS, contracts: 1.5 }, "contracts 请用整数"],
    ["record_option_assignment", { ...ASSIGN_ARGS, assignmentDate: undefined }, "assignmentDate 请用字符串"],
    ["record_option_assignment", { ...ASSIGN_ARGS, accountId: "ALL" }, "accountId"],
    ["record_option_assignment", { ...ASSIGN_ARGS, selectedLots: [2] }, "selectedLots"],
  ])("%s rejects %j without sending a request", async (tool, args, message) => {
    const { fetch, requests } = fakeFetch(() => json(201, G1));
    const result = await call(await connect({ apiUrl: LOCAL, fetch }), tool, args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(requests).toHaveLength(0);
  });
});
