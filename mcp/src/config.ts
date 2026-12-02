/**
 * 后端地址配置（Q286、Q292）：环境变量 OPTIONMGR_API_URL，默认 http://localhost:8080，
 * 只允许 localhost / 127.0.0.1，避免把交易数据发到别处。
 */
export const DEFAULT_API_URL = "http://localhost:8080";

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1"]);

export type ApiUrlConfig =
  | { ok: true; baseUrl: string }
  | { ok: false; message: string };

export function resolveApiUrl(raw: string | undefined): ApiUrlConfig {
  const value = raw === undefined || raw.trim() === "" ? DEFAULT_API_URL : raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, message: invalidMessage(value, "不是合法的地址") };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, message: invalidMessage(value, "只支持 http:// 或 https://") };
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    return { ok: false, message: invalidMessage(value, "只允许 localhost 或 127.0.0.1") };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, message: invalidMessage(value, "不能包含用户名或密码") };
  }
  if ((url.pathname !== "/" && url.pathname !== "") || url.search !== "" || url.hash !== "") {
    return { ok: false, message: invalidMessage(value, "只填协议、主机和端口，如 http://localhost:8080") };
  }
  return { ok: true, baseUrl: url.origin };
}

function invalidMessage(value: string, reason: string): string {
  return `OPTIONMGR_API_URL 配置无效（${value}）：${reason}。请修改 MCP server 登记里的 env 后重启会话。`;
}
