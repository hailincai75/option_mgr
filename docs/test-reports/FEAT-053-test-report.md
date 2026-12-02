# FEAT-053 测试报告

- **测试日期:** 2026-11-29
- **结论:** Verified（自动部分全部通过；验收 10 的人工部分待用户在 investment 项目中确认）
- **后端集成测试:** 不适用（本需求不改 `backend/`，无新接口；集成测试按 Q293 放在 e2e 中，用真实 MCP 客户端调用真实 e2e 后端）
- **E2E 测试:** `e2e/tests/feat-053-mcp.spec.ts`（12 个用例；用 `@modelcontextprotocol/sdk` 1.32.2 的 `Client` + `StdioClientTransport` 启动 `node mcp/dist/index.js`，`OPTIONMGR_API_URL` 指向 worker 的 e2e 后端 18080+slot；不开浏览器页面，写入结果用后端 REST 交叉核对）

## 运行记录
| 检查 | 命令 | 结果 |
|------|------|------|
| MCP 构建 | `cd mcp && npm run build` | 通过 |
| MCP 类型检查 | `cd mcp && npm run typecheck` | 通过 |
| MCP 单元测试 | `cd mcp && npm test` | 2 文件 60 用例全部通过 |
| 后端 boot jar | `cd backend && gradlew.bat bootJar`（无 clean） | 通过（供 e2e 启动后端） |
| e2e 类型检查 | `cd e2e && npx tsc --noEmit` | 通过 |
| 本需求 E2E | `E2E_WORKERS=1 npx playwright test tests/feat-053-mcp.spec.ts` | 12/12 通过（29 s） |
| `backend/`、`frontend/` 零改动 | `git status --short --untracked-files=all backend frontend`、`git diff --stat HEAD -- backend frontend` | 无任何输出（0 个文件） |

**未跑的项目及理由：**
- `gradlew.bat build`（后端全量）和前端 `npm run lint && npm run typecheck && npm test`：本需求没有改 `backend/` 或 `frontend/`（上表已确认零改动），这两部分自上次验证后没有变化；按主会话安排不跑。
- **受影响的旧 E2E spec：** 没有。本需求没有新增或修改任何 testid、页面文字、错误信息、按钮或筛选项（`frontend/` 无改动），所以 `e2e/tests/` 里没有 spec 的断言会受影响。e2e 改动只有：新 spec，以及在 `e2e/package.json` 加了 devDependency `@modelcontextprotocol/sdk` 1.32.2（版本写死）。

## 验收标准结果
场景 M：账户 1"默认账户"无入金；账户 2"小账户"（REST 新建）入金 30,000.00（2026-11-02 10:00）；后端时钟固定 2026-11-27 15:00 美东；虚构标的 IXQZ / IXQY。

| # | 验收标准 | API 测试 | E2E 测试 | 备注 |
|---|---------|---------|---------|------|
| 1 | `list_accounts` → `[{1, 默认账户}, {2, 小账户}]` | — | Pass | 返回纯数组，只有 `id`、`name` |
| 2 | `record_option_open` STO 1 IXQZ 2026-12-18 50P `"120.35"` → `cashChange` 120.35、`frozenChange` 5000.00、`contractLabel`、`accountName` 小账户；现金 30,120.35 / 5,000.00 / 25,120.35；空头 1 张 | — | Pass | 返回值与 `GET /api/option-trades/{id}` 完全相同（原样返回）；`/api/cash/summary`、`/api/option-positions`（账户 2）交叉核对通过；账户 1 无记录 |
| 3 | `list_option_positions`（2，`ixqz`）→ 1 个持仓、空头 2、BTC，批次 A（closeDefault true）、B（false），tradeId 一致 | — | Pass | 另录了 IXQY 持仓，用来证明按标的筛选（小写也能匹配）生效；批次字段与 REST 持仓一致；账户 1 返回 `[]` |
| 4 | 指定批次 [B]、不带 contracts、`"40.65"` → contracts 1、coveredLots 只有 B、frozenChange −5000.00、realizedPnl 54.70；之后只剩 A | — | Pass | 返回值与 REST 一致 |
| 5 | FIFO contracts 1、`"30.65"` → 平掉 A、realizedPnl 89.70；持仓清空；已平仓有这两笔 | — | Pass | `/api/closed-trades` 两行，id、盈亏、被平批次都对上；现金 30,144.40 / 0.00 |
| 6 | 再次指定批次 [B] → 失败，422、`CLOSE_LOTS_INVALID`、原文 `所选批次（2026-11-23 11:00 STO 1 张）已被 2026-11-25 14:00 的 BTC 1 张平掉`；不产生记录 | — | Pass | 返回的是 `isError` 结果，不是协议异常；内容为后端错误体原样 + `httpStatus`；交易数不变 |
| 7 | (a) 422 `CASH_INSUFFICIENT` `可用现金不足以担保卖出 put：需要 5,000.00，可用 0.00`；(b) 400 `VALIDATION_ERROR`，details 含 contracts / `张数必须是正整数`；(c) 404 `ACCOUNT_NOT_FOUND` | — | Pass | 三种都原样带出；两个账户都没有新增交易，现金不变 |
| 8 | 后端没运行 → Q286 中文提示（含地址）、无堆栈；后端起来后不重启 MCP 即可用 | — | Pass | 4 个工具都正好返回 `Option Manager 后端没有运行（http://localhost:<port> 连不上），请先运行 start.cmd`；随后在该端口起一个转发到 e2e 后端的本地代理，同一个 MCP 进程立即可以列账户和录开仓 |
| 9 | 同参数再录开仓 → 失败并指出已有 id、不新增；`allowDuplicate: true` 则录入（Q289） | — | Pass | `DUPLICATE_SUSPECTED`，`existingTradeIds` = [已有 id]；同一分钟不同秒也算重复；下一分钟、净额不同则正常录入 |
| 10 | （人工）在 investment 会话中完成验收 1–4，写入前出现确认，网页与 2–4 一致；`git diff` 中 `backend/`、`frontend/` 无改动 | — | 自动部分 Pass；人工部分待用户 | 自动部分：`backend/`、`frontend/` 零改动（见运行记录）。人工部分（在 investment 的 `.mcp.json` 登记、会话中操作、确认弹窗、网页核对）**待用户执行**，按 `mcp/README.md` 操作 |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| 工具清单：只有 4 个工具（没有修改 / 删除 / 入金等，规则 6、Q291） | Pass | |
| schema：必填项、`accountId` / `contracts` / `lotTradeIds[]` 是 integer，`strike` / `netAmount` 是 string，action / optionType 枚举，可选 `allowDuplicate` 为 boolean | Pass | |
| 工具说明：写明记账不下单、美东时间、含手续费、金额用字符串、先 `list_accounts`；平仓说明里提到先用 `list_option_positions` 查批次 | Pass | 原文是"不下任何真实订单"，断言按含义匹配 |
| 平仓重复（Q289）：同一笔 FIFO 平仓再调一次被拒（否则会悄悄平掉下一个批次 B），`allowDuplicate: true` 才平掉 B | Pass | |
| Q292：`OPTIONMGR_API_URL=http://192.0.2.1:18080` 被拒（文本含 localhost，不发请求）；`http://127.0.0.1:<port>` 正常可用 | Pass | |
| 金额传数字 → schema 拒绝，含"金额请用字符串"；数字行权价、`accountId` 为 `"ALL"` / `1.5` 被拒；不写任何记录 | Pass | SDK 返回 -32602 |
| 后端地址返回非 JSON 的 502 → 失败，含 `502` 和"意外的响应"，无堆栈 | Pass | 用本地假 HTTP 服务 |
| 无持仓账户 → `[]` 而不是报错；两个账户各查各的 | Pass | 在 AC3 中 |

## 发现的 Bug
- 无。

运行中只有一处失败，是测试代码问题：最初的断言要求工具说明里有字面上的"下单"，而实现写的是"不下任何真实订单"，含义符合需求。已把断言改成按含义匹配（必须含"记账"，且要么是"不下单"，要么是"不下" + 6 个字以内 + "订单"），不算放宽需求。

## 疑问 / 需求不清楚的地方
- 验收 2、5 里的"网页现金汇总 / 持仓页 / 已平仓页"，按主会话安排没有开浏览器，而是用页面背后的 REST 接口（`/api/cash/summary`、`/api/option-positions`、`/api/closed-trades`）核对；本需求没有改前端。
- 需求里没有 `docs/api/FEAT-053.md`（没有新增后端接口）；工具的参数和返回格式以 `mcp/README.md` 和 `mcp/src/server.ts` 为准，主会话已确认可以接受。
