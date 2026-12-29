# FEAT-070 按标的显示股息，MCP 录入和查看股息、利息

需求：`docs/requirements/FEAT-070-dividends-by-symbol-and-mcp.md`；Q368、Q369、Q371 = B。依赖 [FEAT-068](FEAT-068.md)（类型、标的、`dividends` / `interest`、流水的 `symbol` / `occurredAtLocal`）。标的和账户名均为虚构，数字与需求场景 J 一致（现在 2026-12-29 10:05 美东）。

**兼容性一览**

| 接口 | 变化 |
|------|------|
| `GET /api/pnl-summary`（[FEAT-069](FEAT-069.md)） | 新增 `symbolTable`。其它字段不变，包括 `bySymbol`、`symbolRanking` |
| `GET /api/positions/underlying-summary`（[FEAT-023](FEAT-023.md)、[047](FEAT-047.md)） | `groups[]` 新增 `dividends`；**`totalPnl` 改为包含股息** |
| MCP | 新工具 `record_cash_income`（18 → 19 个）；`get_period_pnl` 每个周期新增 `dividends`、`interest`；三处说明文字 |
| 其它接口、数据库、测试支持 | 不变 |

没有新端点、新错误码、迁移。没有股息的账户，两个 GET 的已有数字都不变。

---

## `GET /api/pnl-summary`：`symbolTable[]`

已实现 tab 的**按标的表**用它；**图仍用 `symbolRanking`**。随所选范围变化，单账户和 `ALL` 都有，带或不带 `range` 都返回。

| 字段 | 类型 | 说明 |
|------|------|------|
| `symbol` | string \| **null** | `null` = "未填标的"行 |
| `closedCount`、`realizedPnl`、`option`、`stock` | 同 `symbolRanking[]` | 不含股息。没有平仓记录的行都是 0、`"0.00"` |
| `dividends` | string \| null | 该标的在范围内的股息。没有时 `null`（显示 `—`） |

**"未填标的"为什么用 `null`**：任何字符串都可能与真实代码相撞，或以后变成合法代码；`symbol` 列本来就是空。前端判断 `symbol === null` 显示"未填标的"，不加链接。它最多一行。

**行和次序**（后端排好，前端不排序）：
1. 有平仓记录的标的：与 `symbolRanking` 的行、次序、数字逐字相同，只多 `dividends`。
2. 只有股息的标的：股息从高到低，相同时按代码字符编码升序。
3. "未填标的"：有这样的股息时才有。

- 合计行用已有的顶层字段：`closedCount`、`option`、`stock`、`realizedPnlTotal`、`dividends`。不另给合计字段。各行 `dividends` 之和 = 顶层 `dividends`。
- 顶层 `dividends` 为 `null` 时，所有行的 `dividends` 都是 `null`，不显示这一列；此时 `symbolTable` 等于 `symbolRanking`。
- 归属按录入时填的代码，不合并、不按拆股换代码。有平仓记录的行按交割标的归属（FEAT-062），所以 ZEXA1 的平仓和 ZEXA 的股息在同一行。
- 利息不在表里。`ALL`：同一标的跨账户合并为一行。

**为什么新加一个数组**，而不是在 `symbolRanking` 里加行：加行会让这些使用者多出 0 笔的行，"未填标的"还会带来 `null`。

| 现有使用者 | 用什么 | 受影响吗 |
|------|------|------|
| 按标的的图（`RealizedTab`） | `symbolRanking` | 否 |
| 按标的表（`RealizedTab`） | `symbolRanking` | **改用 `symbolTable`** |
| 策略卡片的已实现 | 后端 `PnlSummary.bySymbol` | 否 |
| `GET /api/statistics` 的 `bySymbol` | 自己的计算 | 否 |
| 首页 | `PnlSummary.total` | 否 |
| MCP `get_period_pnl` | 白名单，不取按标的 | 否 |

### 示例

**验收 1**：`?range=ALL`，测试甲。`closedCount` 2、`realizedPnlTotal` `"98.70"`、`dividends` `"70.00"`、`allTime.total.pnl` `"246.90"`。
```json
{
  "symbolTable": [
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "45.00" },
    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "30.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "30.00" }, "dividends": "12.00" },
    { "symbol": "MNOX", "closedCount": 0, "realizedPnl": "0.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "8.00" },
    { "symbol": null, "closedCount": 0, "realizedPnl": "0.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "5.00" }
  ]
}
```

| 验收 | 请求 | `symbolTable`（标的 笔数 已实现 股息） | 顶层 `closedCount` / `realizedPnlTotal` / `dividends` |
|------|------|------|------|
| 2 | 12-24 ~ 12-28 | ZEXA 1 68.70 `null`；QRTV 0 0.00 12.00；MNOX 0 0.00 8.00；`null` 0 0.00 5.00 | 1 / 68.70 / 25.00 |
| 3 | 12-21 ~ 12-23 | ZEXA 0 0.00 45.00 | 0 / 0.00 / 45.00 |
| 3 | 12-14 ~ 12-18 | QRTV 1 30.00 `null` | 1 / 30.00 / `null` |
| 5 | `ALL`，全部 | ZEXA 1 68.70 47.00；其余同验收 1 | 2 / 98.70 / 72.00 |

"所选范围内没有平仓记录"仍看 `closedCount` = 0；此时 `symbolTable` 不为空就显示表。

---

## `GET /api/positions/underlying-summary`

| `groups[]` 字段 | 类型 | 说明 |
|------|------|------|
| `dividends`（新） | string \| null | **该组账户**、该标的全部时间的股息。没有时 `null`（不显示这一项） |
| `totalPnl`（改） | string | 已实现 + `unrealizedPnl` + `dividends`，两个 `null` 都按 0。永不为 `null` |

- 分组集合不变：只有股息、没有持仓的标的没有组（Q196）。没有填标的的股息不归入任何组。
- 按组的 `symbol`（调整后合约为交割标的，如 ZEXA）匹配股息的标的。
- `ALL` 下仍是每个"账户 + 标的"一组，股息不跨账户相加。
- 其它字段和 `excludedLabel` 不变。

### 示例：验收 4（测试甲，唯一一组）
```json
{
  "accountId": 1, "accountName": "测试甲", "symbol": "ZEXA",
  "realized": { "closedCount": 1, "realizedPnl": "68.70",
    "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
  "dividends": "45.00",
  "marketValue": "5100.00", "unrealizedPnl": "100.00", "totalPnl": "213.70", "netPremium": null,
  "optionPositionCount": 0, "hasStockPosition": true,
  "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0, "excludedLabel": null
}
```
MNOX 那笔的标的改为 ZEXA 后：`dividends` `"53.00"`、`totalPnl` `"221.70"`。ZEXA 无报价时 `unrealizedPnl` `null`、`totalPnl` `"113.70"`。

---

## MCP 新工具 `record_cash_income`

**后端**：查重 `GET /api/cash/ledger`，写入 `POST /api/cash/transfers`。都是现有接口。

| 参数 | MCP 校验（不通过时不发请求） | 传给后端 |
|------|------|------|
| `accountId` | 必填，整数 | 请求头 `X-Account-Id` |
| `type` | 必填，`DIVIDEND` / `INTEREST` | `type` |
| `amount` | 必填，字符串；数字 → `金额请用字符串（如 "120.35"），不要用数字` | `amount` |
| `receivedAtLocal` | 必填，字符串 | `occurredAtLocal` |
| `symbol` | 可选，字符串 | `symbol` |
| `note` | 可选，字符串 | `remark` |
| `allowDuplicate` | 可选，布尔 | 不传给后端 |

- 不接受其它参数（同股票工具的 `strict`）。
- 业务规则都由后端判断，不在 MCP 重复：正数、小数位、时间晚于现在、标的格式、利息带标的、账户不存在。
- annotations：`readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false`。

**成功**：后端 `201` 的资金记录原样返回。验收 6（已录入甲 7 笔、乙 3 笔资金记录）：
```json
{
  "id": 11, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "20.00",
  "occurredAt": "2026-12-28T14:30:00Z", "occurredAtLocal": "2026-12-28T09:30:00",
  "remark": null, "ledgerEntryId": 16, "createdAt": "2026-12-29T15:05:00Z"
}
```

### 防重复
查指定账户的流水，`page` 从 1 起、`size=100`。流水按时间倒序，读到某一页最后一行的美东日期**早于**到账日期就停，不必翻完历史。

一行算重复，要同时满足：
- `occurredAtLocal` 的日期 = `receivedAtLocal` 的日期（只比日期）；
- `amount` 数值相等（现有 `decimalKey`，`"20"` = `"20.00"`）；
- `sourceType` 是 `DEPOSIT`；或与 `type` 相同，且不是"两边都有标的而且不同"。参数的标的先去空白、转大写再比较。

这些情况**跳过查重，直接写入**，让后端报自己的错误（一定会被拒绝，不会写入）：金额或时间格式不对；利息带了非空标的；查流水被 4xx 拒绝（如账户不存在）。

查重没有完成（连不上、超时、5xx、结构不符合约定，包括行里没有 `symbol` 或 `occurredAtLocal`）→ **不写入**，按只读失败返回。

**有重复**：不写入，`isError: true`。验收 7：
```json
{
  "code": "DUPLICATE_SUSPECTED",
  "message": "疑似重复录入：本账户已有同一天、同金额的记录（资金记录 id 11：2026-12-28T09:30:00 股息 ZEXA 20.00），本次没有录入。请先向用户确认；如果确实是另一笔，加参数 allowDuplicate: true 再调用。",
  "existingTradeIds": [11],
  "existingTrades": [
    { "id": 11, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "20.00", "occurredAtLocal": "2026-12-28T09:30:00", "note": null }
  ]
}
```
- `id` 是**资金记录 id**（流水行的 `sourceId`），不是流水 `id`，与录入时返回的 `id` 是同一种。
- 字段名沿用 `existingTradeIds` / `existingTrades`，与其它工具一致。多条时都列出，按流水次序，同一 id 只列一次。
- 其中有入金时，`message` 末尾加：`其中有入金：可能已按入金记录，请到资金页把类型改成股息或利息。`

验收 7 的另外两步：标的改为 QRTV → 与 id 11 都有标的且不同 → 录入成功。测试乙 `INTEREST` `"2000.00"` `2026-12-14T10:00` → 命中当天的入金。

**会不会漏**

| 情况 | 结果 |
|------|------|
| 翻页途中有人新增记录 | 后面的行往后移，最多重复读到，不会漏掉原有的行 |
| 翻页途中有人删除记录或改时间 | 跨页的行可能漏掉一行。只有流水超过一页、又恰好同时操作才会发生 |
| 两次调用同时进行 | 都可能查不到对方，**会记两笔**。与现有录入工具相同；工具说明要求逐笔确认、逐笔调用 |
| 写入超时后立即再调，第一次仍未提交 | 理论上可能漏。后端在本机，写入是毫秒级，不另做处理 |

查重和写入不是一个原子操作。要彻底排除，须由后端做幂等键，超出本需求。

### 失败

| 情况 | 返回 |
|------|------|
| 后端 4xx | `httpStatus` + 后端错误体原样，如利息带标的 → 400 `VALIDATION_ERROR`，`details` `symbol`：`只有股息可以填标的`；不存在的账户 → 404 `ACCOUNT_NOT_FOUND` |
| 写入时连接没有建立 | `Option Manager 后端没有运行（…）`，肯定没有记入 |
| 写入超时、断线、5xx、响应不是 JSON | 现有 `writeOnce`，提示为 `可能已经记入；用同样的参数再调一次（不加 allowDuplicate），由防重复检查判断` |

工具自己从不重试。这条提示与其它写工具的"不要直接重试"不同，因为本 MCP 没有查看资金流水的工具，只能靠查重（需求规则 10）。

### 说明（description，少于 2048 个字符）
写全需求规则 8 和 10：只记账、不连接券商；调用前复述账户、类型、标的、金额、到账时间，确认后再调用；股息没说标的时先问一次；金额是实际到账的正数、用字符串；填到账日，不是除息日；只给日期时用当天 09:30（今天还没到 09:30 用当前时间）并在复述里说明；拆股后标的仍填股票代码（ZEXA），不填调整后期权代码（ZEXA1）；预扣税、付给券商的利息、入金、出金、费用到网页资金页记录，零股现金用 `record_fractional_cash`；防重复规则；超时或 5xx 的做法；不能修改或删除，记错到网页处理。

---

## MCP `get_period_pnl`

**请求不变**：每个账户的每个周期仍是 `GET /api/pnl-summary?startDate=&endDate=`，股息、利息取自该响应的**顶层** `dividends`、`interest`（范围内的值，不是 `allTime`）。不多发请求。

| 每个周期新增 | 类型 | 说明 |
|------|------|------|
| `dividends` | string | 该周期的股息；后端为 `null` 时给 `"0.00"` |
| `interest` | string | 该周期的利息，同上 |

- 这是本工具唯一把 `null` 换成 `"0.00"` 的地方（需求规则 11）；其它 `null` 照旧保留。
- 后端响应没有这两个键（旧后端）→ 结构不符合约定，整个工具失败，不能当成 0。
- 原有字段和数字不变。没有跨账户合计。

验收 9，测试甲的 `month`（`quarter` 的 `startDate` 为 `2026-10-01`，`year` 为 `2026-01-01`，其它相同）：
```json
{
  "startDate": "2026-12-01", "endDate": "2026-12-29", "closedCount": 2, "realizedPnlTotal": "98.70",
  "option": { "closedCount": 1, "realizedPnl": "68.70" },
  "stock": { "closedCount": 1, "realizedPnl": "30.00" },
  "dividends": "70.00", "interest": "3.20"
}
```
测试乙：`closedCount` 0、`"0.00"`、`dividends` `"2.00"`、`interest` `"1.80"`。

## MCP 说明文字

| 位置 | 原文 | 改为 |
|------|------|------|
| `get_period_pnl` | 不含股息、利息。 | 已实现盈亏不含股息、利息，它们单独列出（dividends、interest），不要加进已实现。 |
| `SPLIT_NO_SUBSTITUTE_NOTE`（拆股工具共用） | 也不要用入金记零股现金 | 也不要用入金或股息记零股现金 |
| `record_fractional_cash` | 不要用入金或 record_stock_sell 记零股现金 | 不要用入金、股息或 record_stock_sell 记零股现金 |

`mcp/README.md`：工具表加一行；上面三处对应的句子；`get_period_pnl` 的周期字段；防重复和失败两节；"不提供"加上修改 / 删除股息和利息、查询资金流水。顺带更正第 66、68 行过时的数字（写着 14 个工具、`record_` 开头 8 个；改后是 19 个和 11 个）。

已连接的客户端要重新构建并重连后才看到新工具和说明。

---

## 验收数字核对

| 验收 | 核对 |
|------|------|
| 1 | 45.00 + 12.00 + 8.00 + 5.00 = 70.00；98.70 + 100.00 + 70.00 + 3.20 − 25.00 = 246.90 |
| 2 | 12.00 + 8.00 + 5.00 = 25.00 |
| 4 | 68.70 + 45.00 + 100.00 = 213.70；45.00 + 8.00 = 53.00，合计 221.70 |
| 5 | 45.00 + 2.00 = 47.00；70.00 + 2.00 = 72.00 |
| 6 | 45.00 + 20.00 = 65.00；246.90 + 20.00 = 266.90 |

---

## 前端注意

- 表改用 `symbolTable`，图仍用 `symbolRanking`。`rowKey` 不能直接用可为 `null` 的 `symbol`。
- 链接：`closedCount` > 0 才有链接；`symbol` 为 `null` 时一定没有。
- 只有按标的表的合计列标题改为"已实现合计"，按月表不变（两张表现在共用列定义）。
- 保存、修改、删除后的刷新不用改：`refreshAfterChange` 已包含这两个查询。
- 建议的 `data-testid`：`pnl-symbol-dividends`、`pnl-symbol-total-dividends`、`pnl-symbol-unassigned`（"未填标的"文字）、`pnl-symbol-dividends-note`（表下小字）、`underlying-pnl-dividends`。

## 会受影响的旧测试（在 FEAT-068 改过之后）

| 测试 | 原因 | 谁 |
|------|------|----|
| `performance/web/AccountFeeControllerTest`、`period/web/PnlAnalysisControllerTest` | `pnl-summary` 完整 JSON 或排除列表加 `symbolTable` | backend |
| `valuation/domain/UnderlyingSummaryTest` | 新参数和 `totalPnl` | backend |
| `systemtest/Feat023…SystemTestBase`、`Feat047…SystemTestBase` | 组的字段列表、完整 JSON | qa |
| `systemtest/Feat035…SystemTestBase`、`Feat063…`、`Feat067…SystemTest`、`Feat069…SystemTest` 和 `…SystemTestBase` | `pnl-summary` 字段列表、完整 JSON | qa |
| 前端 `test/pnlFixtures.ts`、`PnlAnalysisPage.test`、`UnderlyingPnl.test`、`UnderlyingGroupsPage.test`、`AllAccountsStrategies.test` | 夹具加字段、列标题、策略页说明 | frontend |
| `mcp/test/tools.test.ts` | 工具清单 18 → 19 | backend |
| `mcp/test/splits.test.ts` | 零股现金的说明文字 | backend |
| `performance/web/DividendInterestControllerTest` | `pnl-summary` 完整 JSON；"交易数字不变"排除新字段 | backend |
| `mcp/test/periodPnl.test.ts` | 后端夹具和期望值加两个字段；"不含股息、利息"一句 | backend |
| e2e `feat-040`（第 596 行）、`feat-063`（第 225 行） | 按标的表的列标题 | qa |
| e2e `feat-021`、`feat-023` | 策略页说明全文 | qa |
| e2e `feat-057` | 每个周期的完整内容加两个字段；工具名单 | qa |
| e2e `feat-053`、`feat-055`、`feat-056` | 工具名单加 `record_cash_income` | qa |
| e2e `feat-058`（第 766 行）、`feat-060`（第 423 行） | 工具数 18 → 19 | qa |

## 后端实现要点

- `symbolTable` 的合并和排序放 domain，输入是 `symbolRanking` 和按标的分组的股息（FEAT-068 的同一来源、同一次读取），保证各行之和等于顶层 `dividends`。
- 策略卡片每个账户取自己的股息；`totalPnl` 在 `UnderlyingSummary` 里相加。
- MCP 逻辑放新文件 `mcp/src/cashIncome.ts`；`findInAllPages` 加一个可选的"可以停了"判断，不影响现有调用。
- 测试：每条验收至少一个；另测并列次序、只有未填标的的股息、`ALL` 合并、无报价卡片；MCP 另测停止翻页、跨页命中、同一天股票或期权流水同金额不算重复、入金提示、查重失败不写入、写入超时的提示、说明长度。
