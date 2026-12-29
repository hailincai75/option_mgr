# FEAT-053: 本机 MCP server（在另一个 Claude Code 项目里录入期权交易）

- **Status:** Verified（自动部分通过，见 `docs/test-reports/FEAT-053-test-report.md`；验收 10 的人工部分待用户在 investment 项目中确认）
- **Priority:** P1
- **Depends on:** FEAT-001（开仓）、FEAT-004 / FEAT-051（平仓与指定批次）、FEAT-003 / FEAT-048（持仓批次）、FEAT-033（账户）
- **Scope:**
  - [x] Backend: Done（MCP server，backend-dev 实现，代码在 `mcp/`；**不改 `backend/`**，见 Q285）
  - Frontend: N/A

## 背景 / 用户故事
用户在同一台电脑上还有一个 Claude Code 项目 "investment"（Claude 桌面版 Code 会话），平时在那里讨论交易。用户原话：要"录入交易和平仓的 2 个 API，并且包装成一个 mcp server"；用户已选再加 2 个只读工具。

作为一个期权交易者，我想在 investment 的对话里直接说"在小账户记一笔……"，由 Claude 调用 Option Manager 把开仓 / 平仓记进来，不必切到网页手工录入。

**本系统不向任何券商下单。** 这个 MCP server 只是在 Option Manager 里**记账**（与网页录入相同），不连接券商、不产生任何真实订单；工具名称和说明都要体现"记录"而不是"下单"。

## 已定的口径（沿用）
- 净额含手续费（Q6）；开仓规则、错误码、中文文案全部沿用 FEAT-001；平仓整笔批次（Q21）、指定批次 / 默认 FIFO（Q255、Q257）沿用 FEAT-004 / FEAT-051
- 所有校验和计算（现金、冻结、多空冲突、批次、已实现盈亏）只在后端做（CLAUDE.md）；所有规则按账户独立（Q53）

## 规则
1. **薄包装**：MCP server 只把工具调用转成对本机后端现有 REST 接口的请求（带 `X-Account-Id`），把结果返回给调用方。不改后端、不加接口、不直接读写数据库、不自己做业务计算或业务校验。
2. **4 个工具**（名称为建议，dev 可调整，但要体现"记录"）：
   - `list_accounts`：列出账户
   - `list_option_positions`：列出某账户当前期权持仓及每个批次
   - `record_option_open`：录入开仓（STO / BTO）
   - `record_option_close`：录入平仓（BTC / STC），可指定批次
3. **金额和行权价用字符串**（`"120.35"`、`"50"`），原样传给后端，MCP 不做四舍五入或换算。
4. **错误原样返回**：后端 4xx / 5xx 时，工具返回"失败"（MCP 的错误结果），内容包含 HTTP 状态、`code`、`message`、`details[]`（字段 + 中文信息），不改写、不翻译、不吞掉。成功时返回后端响应的完整 JSON。
5. **后端连不上**时返回明确的中文提示（文案与地址配置见 Q286），不返回原始异常堆栈。
6. **只写开仓和平仓**：不提供修改、删除、入金出金、作废 / 指派 / 行权、股票交易（Q291）。
7. **防重复**（Q289）：`record_option_open` / `record_option_close` 录入前用现有列表接口查同账户、同合约、同方向、同张数、同净额、成交时间在同一分钟的记录；已存在则返回失败（指出已有交易 id），不产生新记录；参数 `allowDuplicate: true`（可选，默认 false）时跳过此检查直接录入。

## 需要的数据和操作（给实现方）
每个工具的输入（JSON Schema 声明类型、必填和枚举；内容校验交给后端，规则 1）与返回：

**`list_accounts`** — 输入：无。返回：账户数组，每项 `id`、`name`（取自账户列表接口，顺序同后端）。

**`list_option_positions`** — 输入：`accountId`（整数，必填，Q287）、`symbol`（可选，只返回该标的，大小写不敏感，在 MCP 里过滤）。返回：持仓数组，每项：
- 合约：`symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel`、`multiplier`
- 方向与张数（多 / 空、带符号或分开表示均可）、`closeAction`（BTC / STC）
- `lots[]`：`tradeId`、`action`、`tradedAtLocal`（美东）、`remainingContracts`、`remainingNetAmount`、`remainingFrozen`、`closeDefault`

均取自现有期权持仓接口（含已过期未处理的持仓，原样带出后端已有的状态字段）；不带行情、Greeks、未实现盈亏。

**`record_option_open`** — 输入：`accountId`、`symbol`、`expirationDate`（`YYYY-MM-DD`）、`strike`（字符串）、`optionType`（`CALL` / `PUT`）、`action`（`STO` / `BTO`）、`contracts`（整数）、`netAmount`（字符串，含手续费）、`tradedAtLocal`（美东本地时间，Q288）；可选 `multiplier`（缺省由后端取 100）、`note`、`allowDuplicate`（规则 7）。调用现有开仓接口。返回：后端的交易表示（含 `id`、`accountName`、`contractLabel`、`cashChange`、`frozenChange`、`tradedAtLocal` 等）。

**`record_option_close`** — 输入：`accountId`、合约四要素、`action`（`BTC` / `STC`）、`netAmount`、`tradedAtLocal`、可选 `note`、`allowDuplicate`（规则 7）；以及：
- `lotTradeIds`（整数数组，可选）：带了 = 指定批次模式，`contracts` 可省略；
- 不带 `lotTradeIds` = FIFO 模式，`contracts` 必填。

调用现有平仓接口，两种模式的含义、校验和错误全部同 FEAT-051。返回：后端的交易表示（含 `coveredLots`、`realizedPnl`、`frozenChange`）。

**工具说明（给调用方 AI 看的 description）** 必须写明：本工具只在 Option Manager 记账、不下单；时间是美东时间；`netAmount` 是含手续费的净额、只填正数；金额用字符串；先用 `list_accounts` 取账户 id；平仓指定批次前先用 `list_option_positions` 查 `tradeId`。

**交付物**：MCP server 源码与测试（位置见 Q285）；一份使用说明（如 `mcp/README.md`）：构建命令、在 investment 项目里登记的配置示例（Q294）、环境变量、后端需先运行。

## 在 investment 对话里能做到什么（给用户验收）
- "我有哪些账户？" → Claude 调 `list_accounts` 列出 id 和名字
- "小账户现在有哪些期权持仓？IXQZ 的批次呢？" → 列出合约、张数和每个批次（开仓时间、张数、净额）
- "在小账户记：2026-11-20 10:30（美东）卖出开仓 1 张 IXQZ 2026-12-18 50P，净收 120.35" → 记入，回复交易 id、现金变动、冻结
- "把 11-23 那笔平掉，买回净付 40.65" → 先查批次、用该批次 `tradeId` 平仓，回复已实现盈亏
- 后端拒绝时（现金不足、批次已被平掉等），Claude 能看到并转述后端的中文原因
- Option Manager 网页上能立刻看到这些记录（与网页录入的完全一样）

## 验收标准
**场景 M：** 账户 1"默认账户"无入金；账户 2"小账户"入金 30,000.00（2026-11-02 10:00）。IXQZ 为虚构标的。以下"调用"均指通过 MCP 客户端（测试中的模拟客户端或 investment 会话）调用工具，时间均为美东。

1. **Given** 场景 M，**When** 调 `list_accounts`，**Then** 返回 `[{id: 1, name: "默认账户"}, {id: 2, name: "小账户"}]`。
2. **Given** 场景 M，**When** 调 `record_option_open`（accountId 2，STO 1 张 IXQZ 2026-12-18 50 PUT，netAmount `"120.35"`，tradedAtLocal `2026-11-20T10:30`），**Then** 成功，返回 `cashChange` `"120.35"`、`frozenChange` `"5000.00"`、`contractLabel` `IXQZ 2026-12-18 50 P`、`accountName` `小账户`；网页现金汇总为 30,120.35 / 5,000.00 / 25,120.35，持仓页有该合约空头 1 张（记作批次 A）。
3. **Given** 验收 2 之后再录 STO 1 张同合约 `"95.35"`、`2026-11-23T11:00`（批次 B），**When** 调 `list_option_positions`（accountId 2，symbol `ixqz`），**Then** 返回 1 个持仓：空头 2 张、`closeAction` BTC，`lots` 依次为 A（`2026-11-20T10:30:00`、1 张、`120.35`、冻结 `5000.00`、`closeDefault` true）、B（`2026-11-23T11:00:00`、1 张、`95.35`、`5000.00`、false），`tradeId` 与验收 2、本条的开仓返回 id 一致。
4. **Given** 验收 3，**When** 调 `record_option_close`（BTC，`lotTradeIds` [B]，不带 contracts，`"40.65"`，`2026-11-25T14:00`），**Then** 返回 `contracts` 1、`coveredLots` 只有 B、`frozenChange` `"-5000.00"`、`realizedPnl` `"54.70"`；再调 `list_option_positions` 只剩批次 A。
5. **Given** 验收 4，**When** 调 `record_option_close`（BTC，不带 `lotTradeIds`，contracts 1，`"30.65"`，`2026-11-26T10:00`），**Then** 按 FIFO 平掉 A，`realizedPnl` `"89.70"`；持仓中不再有该合约；网页已平仓页有这两笔，数字相同。
6. **Given** 验收 4 之后，**When** 再调 `record_option_close`（`lotTradeIds` [B]，`2026-11-27T10:00`），**Then** 工具返回失败，内容含 HTTP 422、`CLOSE_LOTS_INVALID`、`所选批次（2026-11-23 11:00 STO 1 张）已被 2026-11-25 14:00 的 BTC 1 张平掉`；不产生任何记录。
7. **Given** 场景 M，**When** 调 `record_option_open`：(a) accountId 1、STO 1 张 IXQZ 2026-12-18 50 PUT `"120.35"`；(b) accountId 2、contracts 0；(c) accountId 99，**Then** 均失败且原样带出后端结果：(a) 422 `CASH_INSUFFICIENT`、`可用现金不足以担保卖出 put：需要 5,000.00，可用 0.00`；(b) 400 `VALIDATION_ERROR`，`details` 含 `contracts` / `张数必须是正整数`；(c) 404 `ACCOUNT_NOT_FOUND`。
8. **Given** 后端没有运行，**When** 调任一工具，**Then** 返回失败，内容是 Q286 定下的中文提示（含所用后端地址），不含异常堆栈；后端启动后无需重启 MCP server 即可正常调用。
9. **Given** 验收 2 之后，**When** 用完全相同的参数再调一次 `record_option_open`，**Then** 返回失败、内容指出已有记录的交易 id（批次 A 的 id），不产生新记录；**When** 加 `allowDuplicate: true` 再调，**Then** 成功录入（规则 7）。
10. **（人工，用户验收）Given** 按使用说明在 investment 项目登记好 MCP server、Option Manager 在运行，**When** 在 investment 的 Claude Code 会话里用自然语言完成验收 1–4 的操作（用测试账户或之后在网页删除），**Then** 每次写入前都出现工具调用确认；网页上的记录与验收 2–4 相同；`git diff` 中 `backend/`、`frontend/` 没有改动。

## 边界情况
- `tradedAtLocal` 晚于当前时间、到期日早于成交日、多空冲突、multiplier 不一致、平仓张数不是整笔批次等：全部由后端拒绝，按规则 4 带出
- 金额被调用方传成数字（`120.35` 而非 `"120.35"`）：按工具 schema 拒绝，提示"金额请用字符串"（规则 3）
- `accountId` 传 `"ALL"` 或非整数：schema 拒绝（工具只接受单账户整数 id）
- 同一合约在两个账户：按 `accountId` 各查各的，互不影响（Q53）
- `list_option_positions` 账户没有持仓：返回空数组，不是错误
- 后端返回 500 或非 JSON：返回失败，带 HTTP 状态和"后端返回了意外的响应"一类中文提示
- 到期日当天、周末 / 假日成交时间：与网页录入相同，由后端判断
- FEAT-049（Google 登录）已取消（Q363），本 MCP 不需要登录凭证，Q295 不再适用

## Out of Scope
- 修改 / 删除 / 撤销、入金出金、作废 / 指派 / 行权、股票交易、多腿单（Q291）
- 行情、Greeks、盈亏查询工具；按账户名或模糊匹配指定账户（Q287）
- 连接任何券商、下真实订单或 paper trading
- 网络监听（HTTP / SSE 传输）、多用户、远程访问
- 修改 investment 项目的文件（登记由用户按说明自己做）
- 修改 CLAUDE.md（`mcp/` 目录与归属已由主会话加入，见 Q285）

## Open Questions
已定：Q285–Q295 全部按建议（用户 2026-11-29），全文见 decisions.md。

- Q285：Node + TypeScript、官方 `@modelcontextprotocol/sdk`、stdio，放仓库根 `mcp/`，backend-dev 负责
- Q286：`OPTIONMGR_API_URL`，默认 `http://localhost:8080`；连不上提示"Option Manager 后端没有运行（<地址> 连不上），请先运行 start.cmd"
- Q287：`accountId` 必填，不按名字
- Q288：`tradedAtLocal` 必填、美东本地时间，不默认现在；AI 换算时区并向用户确认
- Q289：防重复，同一分钟同参数已存在则失败并给已有 id；`allowDuplicate: true` 才录（规则 7）
- Q290：不做 dryRun，靠工具调用确认 + AI 先复述
- Q291：v1 不提供撤销 / 删除
- Q292：只用 stdio、不开端口、无密钥；后端地址只允许 `localhost` / `127.0.0.1`
- Q293：单元测试模拟 HTTP；集成测试起 test profile 后端（非 8080）跑验收 1–7；验收 10 用户人工做
- Q294：在 investment 项目根 `.mcp.json`（项目范围）登记，用户按说明自己加
- Q295：049 Draft 期间不处理；做 049 时写进 049（049 已取消，Q363，不再适用）

## Implementation Notes

### Backend（MCP server）
- **文件**（`backend/`、`frontend/` 零改动）：`mcp/package.json`、`mcp/package-lock.json`、`mcp/tsconfig.json`（含测试，typecheck 用）、`mcp/tsconfig.build.json`（只编译 `src/` → `mcp/dist/`）、`mcp/src/index.ts`（入口，stdio）、`mcp/src/server.ts`（4 个工具的 schema 与 description）、`mcp/src/tools.ts`（处理逻辑、防重复、错误转换）、`mcp/src/backend.ts`（fetch 封装）、`mcp/src/config.ts`（`OPTIONMGR_API_URL` 校验）、`mcp/test/*.test.ts`（vitest）、`mcp/README.md`（构建、`.mcp.json` 登记示例、工具与返回格式）；`docs/architecture.md` 加「MCP server」一节；`.gitignore` 加 `mcp/dist/`、`mcp/node_modules/`。
- **依赖（写死版本）**：`@modelcontextprotocol/sdk` 1.32.2、`zod` 4.6.7；dev：`typescript` 6.0.3、`vitest` 5.1.0、`@types/node` 22.20.5。Node ≥ 22.12。脚本：`npm run build` / `test` / `typecheck`（未加 eslint）。
- **工具**：名称、参数与需求一致；另加可选 `allowDuplicate`（Q289）。`list_option_positions` 返回持仓数组（不是对象），每行带合约、`direction`、`contracts`、`closeAction` 及后端已有的状态字段（`closable`、`allowedCloseContracts`、`openingNetTotal`、`frozenCash`、`dte`、`expirationStatus`、`daysPastExpiration`、`remainingTradingDays`、`expiresOnAdhocClosure`），`lots[]` 为需求列出的字段加 `note`；行情 / Greeks / 未实现盈亏去掉。
- **错误**：后端 4xx/5xx → `isError`，文本为 JSON：后端错误体原样 + `httpStatus`（5xx 另加 `hint`"后端返回了意外的响应…"）。连不上 → 文本 Q286 原文（含地址）；超时 15 秒另有文案；非 JSON 响应 → "后端返回了意外的响应（HTTP n，不是 JSON…）"。地址不是 localhost / 127.0.0.1（或带路径、用户名）→ 所有工具都返回配置错误、不发请求。schema 错误由 SDK 返回（`MCP error -32602: Input validation error: … 金额请用字符串（如 "120.35"），不要用数字 at netAmount`）。
- **防重复（Q289）**：写之前用 `GET /api/option-trades`（symbol、expirationDate、strike、optionType、action、startDate = endDate = tradedAtLocal 的日期，size 100，翻页最多 20 页）查同一分钟、同张数、同净额（按数值比较，`"120.3"` = `"120.30"`）的记录；有则 `isError`，JSON `{code: "DUPLICATE_SUSPECTED", message, existingTradeIds, existingTrades}`，不写入。指定批次平仓没带 `contracts` 时不比较张数。查询被后端拒绝（4xx）时跳过检查直接写，让写接口返回自己的错误；连不上时返回连不上提示。
- **契约**：没有新增或修改后端接口，所以没有 `docs/api/FEAT-053.md`；工具的参数和返回格式写在 `mcp/README.md`。
- **测试**：`cd mcp && npm test`，60 个用例（模拟 HTTP + SDK `InMemoryTransport` 的真实 MCP 客户端）：4 个工具的请求构造与返回、验收 1–9 的对应行为、错误原样返回（422/400/404/500）、非 JSON、连不上后恢复、超时、非 localhost 被拒、schema 拒绝数字金额 / `ALL`。另用 stdio 实际启动 `dist/index.js` 冒烟（地址指向无服务的端口，返回连不上提示）。
- **已知限制**：防重复依赖交易列表接口，同一分钟同参数的两笔真实交易需要 `allowDuplicate: true`；`dist/` 不进 git，使用前必须 `npm run build`；Q293 的起后端集成测试按主会话安排由 QA 在 `e2e/` 写；FEAT-049 登录实现后本 MCP 需要凭证（Q295）。
