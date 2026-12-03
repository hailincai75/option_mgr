# FEAT-056: MCP 刷新报价与查看盈亏

- **Status:** Verified（验收 10 待用户人工确认）
- **Priority:** P1
- **Depends on:** FEAT-053、FEAT-055（MCP server）、FEAT-016 / FEAT-052（行情与立即刷新）、FEAT-017（未实现盈亏）
- **Scope:**
  - [x] Backend: Done — MCP server（backend-dev 实现，只改 `mcp/` 和文档；**预计不改 `backend/`**，见"现有接口核对"）
  - Frontend: N/A

## 背景 / 用户故事
用户 2026-12-03 原话："下一个功能，我需要mcp open 那个"刷新"按钮的功能，刷新price, 更新盈亏"。

作为期权交易者，我想在另一个 Claude 对话（投资分析）里直接触发网页上的"立即刷新"，并读到最新价格和未实现盈亏，以便不必切到网页、也不必自己抄数字。

## 已定的口径（沿用）
- MCP：Q286（连不上的提示）、Q287（`accountId` 必填）、Q292（只用 stdio，后端只允许本机）、Q293（测试方式）、Q294（登记方式不变）
- 行情：全系统一份、不分账户；刷新冷却 60 秒；失败保留上次报价（Q141 / Q144）；刷新成功会替换手动价（Q140 / Q148）；收盘后的空报价不覆盖已有有效报价（Q265）；已过期合约不再拉取（Q150）
- 盈亏：空头市值为负（Q152）；不预估平仓手续费（Q153）；已过期未处理、无报价的不计算、不计入合计（Q156 等，FEAT-017）

## 规则
（按 Q306–Q308 已定方案。）

1. **薄包装**：只调现有 REST。价格、市值、盈亏、合计都原样取自后端，金额为字符串；MCP 不计算、不重新合计、不把 `null` 换成 0。后端错误原样返回。
2. **新增 2 个工具**（名称为建议，Q306）；原有 8 个工具的参数和返回不变：
   - `refresh_quotes`：等同网页的"立即刷新"，无参数，刷新所有账户持有的标的
   - `get_unrealized_pnl`：只读，返回某账户的合计和每个持仓的价格、市值、未实现盈亏；不触发刷新
3. **刷新的影响范围**：只更新报价（包括用自动报价替换手动价，与网页按钮相同），不改交易、现金、已实现盈亏。
4. **刷新结果的说明文字** `message`：MCP 按后端结果拼一句中文，其它字段原样返回。下列情况都**不是**工具错误：

   | 后端结果 | `message` |
   |------|------|
   | 全部更新 | `已刷新 2 个标的的报价` |
   | 有标的没有完全更新 | `已刷新，但 N 个标的没有完全更新：` 后面逐个列出标的和原因，以 `；` 分隔 |
   | 没有需要跟踪的标的 | `没有需要刷新的标的` |
   | 冷却中（Q307） | `1 分钟内已刷新过（上次 2026-11-23 10:02:00 美东），这次没有重新拉取；2026-11-23 10:03:00 美东后可再刷新` |

   没有完全更新的原因：
   - `FALLBACK` → `QRTV（期权报价没有更新，仍是上次的值；标的价已更新）`
   - `FAILED` → `QRTV（期权报价和标的价都没有更新，仍是上次的值）`
   - `SUCCESS` 但没拿到标的价 → `QRTV（标的价没有更新，仍是上次的值）`

   是否失败只看每个标的的结果，不看顶部提示 `warning`：非交易时段即使全部失败，`warning` 也可能为空。
5. **超时**：
   - 刷新是同步的：标的逐个、每个到期日一次请求，两次请求间隔约 1 秒，还可能先等正在进行的定时拉取。所以 `refresh_quotes` 等待上限为 **120 秒**；其它工具仍为 15 秒。
   - 超过上限 → 返回失败：`刷新超过 120 秒还没有完成（<地址>）。后端可能仍在刷新，请不要马上再次刷新；等 1–2 分钟后用 get_unrealized_pnl 查看报价时间`。
   - 工具任何情况下都不自动重试、不等待冷却结束。
6. **工具说明（给调用方 AI 看的 description）**：
   - `refresh_quotes`：刷新全部账户；只更新报价（规则 3），会替换手动价；可能要几十秒；1 分钟内只能刷新一次，冷却中直接读盈亏即可，不要循环重试；之后用 `get_unrealized_pnl` 看结果。
   - `get_unrealized_pnl`：
     - 先用 `list_accounts` 取账户 id；想要最新价先调 `refresh_quotes`
     - 报价有延迟，非交易时段是最近一次的价格；向用户报数字时带上报价时间，有手动价或"行情未更新"标记时要说明
     - 期权空头市值为负；未实现盈亏不含将来的平仓手续费
     - `null` 表示无法计算（无报价，或已到期待处理），不是 0；合计不含这些持仓，要把 `excludedLabel` 告诉用户
   - `list_option_positions`、`list_stock_positions` 的说明各加一句：看价格和盈亏用 `get_unrealized_pnl`。

## 需要的数据和操作（给实现方）
**`refresh_quotes`**：无输入。返回 `message`（规则 4）加后端刷新结果的原字段：`performed`、`reason`、`results[]`、`status`。

**`get_unrealized_pnl`**：输入只有 `accountId`（整数，必填）。返回（字段原样取自现有接口）：
- `accountId`、`asOfDate`
- `summary`：`option` / `stock` / `total`，各有 `marketValue`、`unrealizedPnl`、`includedCount`、`noQuoteCount`、`expiredPendingCount`；另有 `excludedLabel`
- `options[]`：
  - 持仓：`contractLabel`、`symbol`、`expirationDate`、`strike`、`optionType`、`direction`、`contracts`、`multiplier`、`openingNetTotal`、`expirationStatus`
  - 盈亏：`marketValue`、`unrealizedPnl`、`unrealizedPnlPercent`、`unrealizedStatus`、`unrealizedLabel`
  - `optionQuote`：`bid`、`ask`、`mark`、`markBasis`、`source`、`quoteTimeLocal`、`manual`、`manualEnteredAtLocal`、`contractStatusLabel`、`fetchFailed`、`staleLabel`
  - `underlyingQuote`：`price`、`source`、`quoteTimeLocal`、`manual`、`manualEnteredAtLocal`、`fetchFailed`、`staleLabel`
- `stocks[]`：`symbol`、`shares`、`totalCost`、`averageCost`；盈亏 5 个字段同上；`quote`（字段同 `underlyingQuote`）
- `marketData`：行情状态的 `stale`、`warning`、`lastSuccessAtLocal`、`lastAttemptAtLocal`、`lastRefreshAtLocal`、`refreshAvailableAt`、`refreshAllowed`

任一后端请求失败 → 整个工具返回失败，不返回一部分数据。

**现有接口核对**（PM 对照 FEAT-016 / 017 / 052 契约，没有发现需要改后端的地方）：
- 立即刷新、行情状态：现有接口都有，不需要账户。
- 账户合计、期权持仓、股票持仓：现有接口已含上列全部字段。
- `refreshAvailableAt` 只有 UTC，没有美东字段；`message` 里的美东时间由 MCP 换算，只是格式化。

**文档**：更新 `mcp/README.md`（两个工具、冷却、等待时间、更新后需重新构建并重启会话）和 `docs/architecture.md` 的 MCP 一节。

## 用户看到什么
- "刷新一下报价，看看小账户现在盈亏多少" → Claude 先刷新，再回复合计、各持仓的盈亏和报价时间
- 一分钟内再说"再刷新" → Claude 说明刚刷新过、何时可再刷新，并给出现有数字
- 某个标的拉取失败 → Claude 指出是哪个标的、用的是什么时间的旧价
- 网页刷新后看到同样的价格和盈亏

## 验收标准
**场景 S：** 标的均为虚构；后端用现有测试支持的假行情源和可调时钟，不访问真实行情源。时钟 2026-11-23（星期一）10:00 美东。账户 1"默认账户"无持仓；账户 2"小账户"现金充足，有：
- P1：STO 1 张 QRTV 2026-12-18 50P，净额 118.70
- P2：BTO 2 张 QRTV 2026-12-18 55C，净额 301.30
- P3：STO 1 张 IXQZ 2026-12-18 65C，净额 84.35
- P4：STO 1 张 QRTV 2026-12-18 47.5P，净额 45.00（假行情源的链中没有它）
- 股票：IXQZ 100 股，总成本 5,880.00

假行情（bid / ask）；报价时间等于该列时间：

| | 10:00 | 10:02 |
|---|---|---|
| QRTV 标的价 / IXQZ 标的价 | 52.40 / 61.10 | 53.10 / 62.00 |
| P1 / P2 / P3 | 1.20/1.30、1.80/1.90、0.80/0.90 | 0.90/1.00、2.00/2.10、1.00/1.10 |

10:00 已刷新一次。未注明时 `accountId` 为 2，调用均通过 MCP 客户端。合计写作 市值 / 未实现盈亏。

1. **刷新后盈亏更新**
   **Given** 场景 S，`get_unrealized_pnl` 的合计为 期权 `"160.00"` / `"61.75"`、股票 `"6110.00"` / `"230.00"`、总计 `"6270.00"` / `"291.75"`
   **When** 10:02 调 `refresh_quotes`，再调 `get_unrealized_pnl`
   **Then** 刷新返回 `performed` true，`message` `已刷新 2 个标的的报价`；合计变为 期权 `"210.00"` / `"111.75"`、股票 `"6200.00"` / `"320.00"`、总计 `"6410.00"` / `"431.75"`。

2. **每个持仓的价格和盈亏**
   **Given** 第 1 条之后 **When** 调 `get_unrealized_pnl` **Then** 各行如下，报价时间都是 `2026-11-23T10:02:00`，`manual` 都是 false：

   | 持仓 | 价格 | 市值 | 未实现盈亏 | 百分比 |
   |------|------|------|------|------|
   | P1 | `"0.95"` | `"-95.00"` | `"23.70"` | `"19.97"` |
   | P2 | `"2.05"` | `"410.00"` | `"108.70"` | `"36.08"` |
   | P3 | `"1.05"` | `"-105.00"` | `"-20.65"` | `"-24.48"` |
   | IXQZ 股票 | `"62.00"` | `"6200.00"` | `"320.00"` | `"5.44"` |

   **And** `accountId` 1 → 两个列表为空，合计全部 `"0.00"`，不是错误。

3. **无报价和已到期待处理不当作 0**
   **Given** 第 1 条之后，账户 2 另有已过期未处理的 STO 1 张 QRTV 2026-11-20 45P（净额 60.00）**When** 调 `get_unrealized_pnl` **Then** P4 的 `mark`、`marketValue`、`unrealizedPnl` 为 `null`，`unrealizedStatus` `NO_QUOTE`；45P 的 `marketValue`、`unrealizedPnl` 为 `null`，`unrealizedStatus` `EXPIRED_PENDING`；总计仍为 `"6410.00"` / `"431.75"`，`excludedLabel` `1 个持仓无报价、1 个持仓已到期待处理，未计入`。

4. **冷却中**
   **Given** 第 1 条之后 **When** 10:02:30 再调 `refresh_quotes` **Then** 不是错误：`performed` false、`reason` `COOLDOWN`，`message` 为规则 4 冷却一行的原文；假行情源没有收到新请求；`get_unrealized_pnl` 照常返回第 1 条的合计。
   **When** 10:03:00 再调 **Then** `performed` true。

5. **部分标的失败**
   **Given** 第 1 条之后，假行情源改为 QRTV 的 Yahoo 请求连不上、Finnhub 返回 52.90，IXQZ 不变 **When** 10:10 调 `refresh_quotes` **Then** 不是错误，`message` `已刷新，但 1 个标的没有完全更新：QRTV（期权报价没有更新，仍是上次的值；标的价已更新）`；`get_unrealized_pnl` 中 P1 仍为 `"0.95"` / `"23.70"`，`staleLabel` `行情未更新（上次：11-23 10:02）`，其 `underlyingQuote.price` `"52.90"`；总计仍为 `"6410.00"` / `"431.75"`。
   **And** 假行情源改为两个标的的 Yahoo、Finnhub 都连不上，10:12 再刷新 → 仍不是错误，`message` 列出 IXQZ 和 QRTV，都是"期权报价和标的价都没有更新"；总计不变。

6. **非交易时段**
   **Given** 第 1 条之后，假行情源改为所有合约 bid / ask 为 0、标的价和报价时间同 10:02 **When** 时钟设为 2026-11-28（星期六）12:00，调 `refresh_quotes` 再调 `get_unrealized_pnl` **Then** 刷新 `performed` true、`message` `已刷新 2 个标的的报价`；P1 仍为 `"0.95"`，报价时间仍为 `2026-11-23T10:02:00`；总计仍为 `"6410.00"` / `"431.75"`。

7. **只动报价；手动价被替换**
   **Given** 场景 S，在网页上把 P1 的 Mark 手动设为 1.40（`get_unrealized_pnl` 中 P1 的 `mark` `"1.40"`、`manual` true、`unrealizedPnl` `"-21.30"`）**When** 10:02 调 `refresh_quotes` **Then** P1 变为 `"0.95"`、`manual` false、`"23.70"`；账户 2 的交易记录、现金汇总、已实现盈亏与刷新前完全相同。

8. **慢刷新和超时**（单元测试，模拟 HTTP 与时间）
   **Given** 后端 20 秒后才返回刷新结果 **When** 调 `refresh_quotes` **Then** 正常返回结果。
   **Given** 后端超过 120 秒没有返回 **Then** 返回失败和规则 5 的提示原文，只发过 1 次刷新请求。
   **And** `get_unrealized_pnl` 的等待上限仍为 15 秒。

9. **工具列表和错误**
   **Given** MCP server 已启动 **When** 客户端列出工具 **Then** 共 10 个，原有 8 个的参数不变；`refresh_quotes` 没有参数；两个新工具的说明各含规则 6 中适用于它的每一点。
   **And** `get_unrealized_pnl` 传不存在的 `accountId` 999 → 返回失败，带 404 和 `ACCOUNT_NOT_FOUND`。
   **And** 后端没有运行时调任一新工具 → 返回 Q286 的中文提示（含地址），不含异常堆栈；后端启动后不必重启 MCP server 即可调用。

10. **（人工，用户验收）**
    **Given** 已重新构建 MCP 并重启投资分析会话 **When** 说"刷新报价，看看现在盈亏多少" **Then** Claude 先刷新再给出合计、各持仓盈亏和报价时间，与网页持仓页一致；马上再说"再刷新一次"，Claude 说明刚刷新过，不反复重试。

## 边界情况
- **与网页按钮共用冷却**：网页刚点过"立即刷新"，MCP 也会在冷却中，反之亦然。定时拉取不影响冷却。
- **冷却中不代表上次成功**：上次刷新可能失败或仍在进行，以每行的报价时间和 `staleLabel` 为准。
- **刷新超过 60 秒**：冷却从刷新开始时算起，此时再刷新会被后端接受并重复拉取，所以超时提示要求不要马上再刷新。
- **刷新进行中读盈亏**：可能一部分标的已是新价，合计与各行也可能取自前后两个时刻；刷新结束后再读即一致。
- **刷新中途后端停掉**：返回 Q286 的提示，已存的报价保留。
- **到期日当天**：仍拉取、正常计算（FEAT-017）。
- **指数期权**：不拉取，显示无报价（Q149），除非有手动价。
- **成本为 0**：百分比为 `null`，金额照常。

## Out of Scope
- 后端、前端的任何改动；刷新频率和冷却时间的调整
- 只刷新某个标的或某个账户；自动定时刷新、价格提醒
- 通过 MCP 设置 / 清除手动价
- 一次返回所有账户的合计（逐个账户调用）
- Greeks、已实现盈亏、每个批次的未实现盈亏（Q308）
- 查询没有持仓的标的的价格；连接券商、下真实订单

## Open Questions
无。Q306–Q308 已定（全部按建议 A，用户 2026-12-03，见 `docs/decisions.md`）。

## Implementation Notes

### Backend（MCP server，backend-dev，2026-12-03）
- **文件**：新增 `mcp/src/quotes.ts`、`mcp/test/quotes.test.ts`；修改 `mcp/src/server.ts`（两个工具、进度通知、两个 `list_` 工具说明各加一句）、`mcp/src/backend.ts`（单次请求的等待上限）、`mcp/src/tools.ts`（只改注释）、`mcp/test/tools.test.ts`（工具数 8 → 10）、`mcp/README.md`、`docs/architecture.md`。没有改 `backend/`，没有新接口，所以没有 `docs/api/FEAT-056.md`。
- **结果语义已对照 `QuoteFetchService` / `SymbolFetch`**，与规则 4 一致。`SUCCESS` 但没拿到标的价 = `underlyingPriceSource` 为 `null`；标的价来自 Finnhub 时算完全更新。
- **响应异常**：`performed` / `reason` / `result` 出现不认识的值，或缺约定字段，返回失败，不拼说明文字，也不把缺字段当 `null`。
- **可再刷新的时间**：不足一秒向上取整，避免到了所写的时间仍在冷却；整秒时与规则 4 原文相同。
- **未知参数**：两个新工具都拒绝（如给 `refresh_quotes` 传 `symbol`），以免误以为只刷新了一部分。
- **超时**：只有 `refresh_quotes` 为 120 秒。Node 内置 fetch 自身的上限是 300 秒，不会先触发；用构建后的 `dist` 和本机模拟 HTTP 服务实测，115 秒返回的刷新正常，一直不返回的在 120 秒失败。
- **客户端超时**：SDK 客户端默认 60 秒。客户端给了 `progressToken` 时每 10 秒发一次进度通知。
- **共用行为的小改动**：读响应体途中超时，现在报"没有响应（超时）"，原来报"不是 JSON"；对所有工具生效。
- **已知限制**：
  - 客户端不请求进度，或收到进度不重新计时，仍可能先于 120 秒超时；此时后端会继续刷新，处理方法同规则 5（README 已写）。
  - 只有股票持仓的标的，`FALLBACK` / `FAILED` 的文字仍会提到"期权报价"（按规则 4 原文）。
  - 期权链拉取成功但其中没有某个持仓合约时，该标的仍算已刷新（同验收 1 的 P4）；以 `get_unrealized_pnl` 各行为准。
- **测试**：`npm run typecheck`、`npm test`（180 个用例，其中新增 58 个）、`npm run build` 通过。没有对真实后端跑过，集成测试由 QA 做。
