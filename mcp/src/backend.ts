/**
 * 对本机 Option Manager 后端 REST API 的极薄封装。
 * 不做任何业务计算或业务校验；只负责拼请求、区分"成功 / 后端报错 / 连不上 / 意外响应"。
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type QueryValue = string | number | undefined;

export interface BackendRequest {
  method: "GET" | "POST" | "PUT";
  path: string;
  accountId?: number;
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** 只对本次请求生效的等待上限；不填用客户端默认值（15 秒） */
  timeoutMs?: number;
}

export type BackendResult =
  /** 2xx 且响应体是 JSON */
  | { kind: "ok"; status: number; data: unknown }
  /** 4xx / 5xx 且响应体是 JSON（后端统一错误格式） */
  | { kind: "httpError"; status: number; body: unknown }
  /** 连不上（没启动、端口不对）、超时或中途断线。notSent：连接没有建立，后端肯定没收到请求 */
  | { kind: "unreachable"; timedOut: boolean; notSent: boolean }
  /** 有响应但不是 JSON（例如端口上跑的不是 Option Manager） */
  | { kind: "unexpected"; status: number; contentType: string | null };

export interface BackendClientOptions {
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/** 连接阶段的错误：请求肯定没有发出。其它网络错误（如 ECONNRESET）可能发生在后端收到请求之后 */
const CONNECT_ERROR = /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)\b/;

function isConnectError(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  if (!(cause instanceof Error)) return false;
  return CONNECT_ERROR.test(`${String((cause as NodeJS.ErrnoException).code ?? "")} ${cause.message}`);
}

export class BackendClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(options: BackendClientOptions) {
    this.baseUrl = options.baseUrl;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async request(req: BackendRequest): Promise<BackendResult> {
    const url = new URL(req.path, this.baseUrl);
    for (const [key, value] of Object.entries(req.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (req.accountId !== undefined) headers["X-Account-Id"] = String(req.accountId);
    const controller = new AbortController();
    const init: RequestInit = { method: req.method, headers, signal: controller.signal };
    if (req.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(req.body);
    }

    // Node 内置 fetch 自身等待响应头 / 响应体的上限是 300 秒，所以以这里的上限为准
    const timer = setTimeout(
      () => controller.abort(new DOMException("backend request timed out", "TimeoutError")),
      req.timeoutMs ?? this.timeoutMs,
    );
    try {
      return await this.send(url, init);
    } finally {
      clearTimeout(timer);
    }
  }

  private async send(url: URL, init: RequestInit): Promise<BackendResult> {
    let response: Response;
    try {
      // 每次调用都重新连接：后端后启动也不需要重启 MCP server
      response = await this.fetchImpl(url.toString(), init);
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      return { kind: "unreachable", timedOut, notSent: !timedOut && isConnectError(error) };
    }

    const contentType = response.headers.get("content-type");
    let text: string;
    try {
      text = await response.text();
    } catch {
      if (init.signal?.aborted) return { kind: "unreachable", timedOut: true, notSent: false };
      return { kind: "unexpected", status: response.status, contentType };
    }
    let parsed: unknown;
    try {
      parsed = text === "" ? undefined : JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined || (contentType !== null && !contentType.toLowerCase().includes("json"))) {
      return { kind: "unexpected", status: response.status, contentType };
    }
    if (response.ok) return { kind: "ok", status: response.status, data: parsed };
    return { kind: "httpError", status: response.status, body: parsed };
  }
}
