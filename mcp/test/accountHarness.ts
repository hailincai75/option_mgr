/** 按账户查询的只读工具共用的测试夹具（FEAT-071、FEAT-072）。账户均为虚构 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../src/backend.js";
import { backendError, call, connect, fakeFetch, json, parsed, text, type RecordedRequest } from "./helpers.js";

const LOCAL = "http://localhost:8080";
const ACCOUNTS = [
  { id: 1, name: "甲", brokerNote: null },
  { id: 2, name: "乙", brokerNote: null },
];

export type Json = Record<string, unknown>;
export type Bodies = Record<string, (accountId: string, req: RecordedRequest) => unknown>;

/** 按路径给响应体；返回 Response 时原样使用 */
export async function connected(bodies: Bodies) {
  const { fetch, requests } = fakeFetch((req) => {
    if (req.path === "/api/accounts") return json(200, ACCOUNTS);
    const account = ACCOUNTS.find((a) => req.path === `/api/accounts/${a.id}`);
    if (account) return json(200, account);
    const body = bodies[req.path];
    if (!body) return backendError(404, "ACCOUNT_NOT_FOUND", "Account 999 not found", req.path);
    const value = body(req.headers["x-account-id"] ?? "", req);
    return value instanceof Response ? value : json(200, value);
  });
  return { client: await connect({ apiUrl: LOCAL, fetch }), requests };
}

export async function run(tool: string, bodies: Bodies, args: Json = {}) {
  const { client, requests } = await connected(bodies);
  const result = await call(client, tool, args);
  return { result, requests, accounts: result.isError ? [] : (parsed(result) as { accounts: Json[] }).accounts };
}

/** 对响应体做一处修改；测试错误的类型 */
export type Loose = any;
export type WrongValue = [path: string, change: (body: Loose) => unknown];
export const set = (assign: (body: Loose) => void) => (body: Loose) => (assign(body), body);

/** 验收 8：任一请求失败、超时、连不上、响应不符合约定时整个工具失败；args 是该工具的必填参数 */
export function describeFailures(tool: string, good: Bodies, wrong: WrongValue[], args: Json = {}): void {
  describe(`${tool}: failures (acceptance 8)`, () => {
    const paths = Object.keys(good);
    afterEach(() => vi.useRealTimers());

    it.each(paths)("a 500 of the second account on %s fails the whole tool, without a retry", async (path) => {
      const { result, requests } = await run(tool, {
        ...good,
        [path]: (id, req) => (id === "2" ? backendError(500, "INTERNAL_ERROR", "Internal server error", path) : good[path]!(id, req)),
      }, args);
      expect(result.isError).toBe(true);
      expect(parsed(result)).toMatchObject({ httpStatus: 500, code: "INTERNAL_ERROR" });
      expect(text(result)).not.toMatch(/甲|accounts/);
      expect(requests.filter((r) => r.path === path && r.headers["x-account-id"] === "2")).toHaveLength(1);
    });

    it("the second account not answering within 15 seconds fails the whole tool", async () => {
      vi.useFakeTimers();
      const { fetch: answers } = fakeFetch((req) =>
        req.path === "/api/accounts" ? json(200, ACCOUNTS) : json(200, good[req.path]!("1", req)),
      );
      const fetch: FetchLike = (input, init) =>
        new Headers(init?.headers).get("x-account-id") === "2"
          ? new Promise((_resolve, reject) => {
              init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason as Error));
            })
          : answers(input, init);
      const pending = call(await connect({ apiUrl: LOCAL, fetch }), tool, args);
      let settled = false;
      void pending.finally(() => (settled = true));
      await vi.advanceTimersByTimeAsync(14_900);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("后端没有响应");
      expect(text(result)).not.toContain("甲");
    });

    it("says the backend is not running (Q286)", async () => {
      const fetch: FetchLike = () =>
        Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) }));
      const result = await call(await connect({ apiUrl: LOCAL, fetch }), tool, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe(`Option Manager 后端没有运行（${LOCAL} 连不上），请先运行 start.cmd`);
    });

    it.each(paths)("a response of %s without the agreed fields fails, it is not empty", async (path) => {
      const { result } = await run(tool, { ...good, [path]: () => ({}) }, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("结构不符合约定");
    });

    it.each(wrong)("a value of the wrong type fails: %j", async (path, change) => {
      const { result } = await run(tool, {
        ...good,
        [path]: (id, req) => change(structuredClone(good[path]!(id, req)) as Loose),
      }, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("结构不符合约定");
    });

    it("refuses unknown parameters and a text account id without a request", async () => {
      for (const bad of [{ foo: 1 }, { accountId: "1" }]) {
        const { result, requests } = await run(tool, good, { ...args, ...bad });
        expect(result.isError).toBe(true);
        expect(text(result)).toContain("foo" in bad ? "本工具没有这些参数：foo" : "accountId 必须是整数账户 id");
        expect(requests).toEqual([]);
      }
    });
  });
}
