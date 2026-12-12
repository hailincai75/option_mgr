# FEAT-054 股票按批次选择（每笔股票出库保存所扣批次；股票 FIFO 自动重新匹配取消）

> **FEAT-028 修订**：拆股时点之后，`lot-choices` 的剩余股数 / 成本及重放所用批次为拆股调整后的值（批次 `tradeId` 不变）；`selectedLots` 引用 `SPLIT` / `FRACTION_CASH` → `STOCK_LOTS_INVALID` a；记录拆股使之后出库的所扣批次不成立 → `STOCK_LOTS_INVALID`（`记录合股（8 : 1）后，…`）。见 [FEAT-028.md](FEAT-028.md)。

口径：Q296 A（**所有**股票出库都保存所扣批次，含默认 FIFO 的；之后重放用保存值，失效则拒绝；已有出库按现在的 FIFO 结果写入）、Q297 A（每个批次可只扣一部分，成本按 Q69 / Q87）、Q298 A（卖出 call 时不指定批次，覆盖只看股数）、Q299 A（被指派 / 行权仍不能修改，删除后重记再选）、Q300 A（可选批次列：来源、时间、剩余股数、剩余成本、每股成本、FIFO 默认）、Q301 A（股票卖出可改所选批次，写审计）。Q259 修订为"股票卖出、call 被指派交股、put 行权交股可指定股票批次，默认 FIFO"。做法参照 [FEAT-051.md](FEAT-051.md)。

示例中 QRTV 是虚构标的，甲（账户 id 2）/ 乙（账户 id 3）是虚构账户。所有接口都要求 `X-Account-Id`（FEAT-033）；写接口收到 `ALL` 仍 400 `ALL_ACCOUNTS_READ_ONLY`，新的读接口收到 `ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`。MCP（FEAT-053）没有股票工具，不变（股票工具见 FEAT-055）。

**兼容性一览**

| 接口 | 新增（兼容） | **行为变化** |
|------|-------------|-------------|
| `POST /api/stock-trades`（FEAT-011） | `SELL` 可带 `selectedLots`；带了时 `shares` 可省略 | 新错误码 `STOCK_LOTS_INVALID`；补录不再让之后的出库按 FIFO 重新匹配（见「重放」） |
| `PUT /api/stock-trades/{id}`（FEAT-011） | `SELL` 可带 `lotMode`、`selectedLots`（Q301） | 修改 / 删除批次来源记录时，引用它的出库不再重新匹配，失效 → `STOCK_LOTS_INVALID`；只改时间 / 股数而不带 `lotMode` 时，已有出库保留所扣批次（见下）；审计新增 `lotMode`、`selectedLots` |
| `DELETE /api/stock-trades/{id}` | — | 删除被出库选中的批次来源 → `STOCK_LOTS_INVALID`（原来可能按 FIFO 改配成功） |
| `POST /api/option-trades/assignments`（FEAT-013 / 041） | 空头 call 可带 `selectedLots`；`assignment.lotMode` | 新错误码 `STOCK_LOTS_INVALID`；put 被指派生成的 `ASSIGN_BUY` 补录不改变之后出库的所扣批次 |
| `POST /api/option-trades/exercises`（FEAT-014） | 多头 put 可带 `selectedLots`；`exercise.lotMode` | 同上（call 行权生成的 `EXERCISE_BUY` 同理） |
| `DELETE /api/option-trades/{id}`（`ASG` / `EXR`） | — | 删除生成了被选中批次（`ASSIGN_BUY` / `EXERCISE_BUY`）的被指派 / 行权 → `STOCK_LOTS_INVALID` |
| **新** `GET /api/stock-trades/lot-choices` | 新出库（卖出 / call 被指派 / put 行权）表单的可选批次 | — |
| **新** `GET /api/stock-trades/{id}/lot-choices` | 修改股票卖出表单的可选批次 | — |
| 股票记录表示（`/api/stock-trades/**`，含列表 `ALL`） | `lotMode` | `soldLots` / `soldCost` / `realizedPnl` = 保存的所扣批次，不再随补录 / 修改变化；字段与格式不变 |
| 期权交易表示的 `assignment` / `exercise` | `lotMode` | `soldLots` / `soldCost` / `stockRealizedPnl` / `proceeds` 按保存的所扣批次 |
| `GET /api/closed-trades`（股票行） | `lotMode` | `soldLots` 按保存的所扣批次 |
| `GET /api/audit-log` | 股票卖出的 `before` / `after` 新增 `lotMode`、`selectedLots`；`changes` 可出现 `selectedLots`；call `ASG` / put `EXR` 删除审计 `before` 新增 `lotMode`、`selectedLots` | — |

不变：持股检查（Q15）、覆盖检查（FEAT-039 E2 / E3、Q113，只看股数，规则 5）、现金检查、期权批次（FEAT-051）、作废、持仓接口（`GET /api/stock-positions` 字段不变，`lots[]` 按保存的所扣批次扣减后的剩余给出，对已有数据结果不变）。

---

#### 概念

- **股票批次（规则 1）**：每条 `BUY`、`TRANSFER_IN`、`ASSIGN_BUY`、`EXERCISE_BUY` 股票记录是一个批次，用该股票记录 id（`tradeId`）表示。
- **出库（规则 2）**：`SELL`、`ASSIGN_SELL`（call 被指派）、`EXERCISE_SELL`（put 行权）。每个出库有 `lotMode`：
  - `FIFO`：保存时从成交时点剩余的最早批次开始扣（与现在相同），把扣到的批次和股数保存下来；
  - `SPECIFIED`：用户指定的批次和股数。
- **出库股数**：卖出 = `shares`；被指派 / 行权 = 张数 × multiplier。
- **出库时点与顺序**：股票重放仍按 `(tradedAt, 股票记录 id)`（Q19）。新录入的出库排在同一时间已有记录之后（被指派 / 行权在 16:00）；修改不改变录入顺序（id）。
- **所选批次规则（规则 3）**：每项 `{tradeId, shares}`；`tradeId` 是同一账户、同一标的的批次；在出库时点已存在（`(tradedAt, id)` 在出库之前）；`shares` ≤ 该批次在出库时点的剩余股数（扣掉更早出库保存的股数之后）；不重复；`shares` 之和 = 出库股数。
- **保存（规则 6，Q296 A）**：每个出库（两种模式）都在库里保存它的所扣批次与股数（表 `stock_sell_lot`，见「迁移」）。之后任何重放（补录、修改、删除）都用保存值，**不再按 FIFO 重新匹配**。只保存股数，**不保存成本**。
- **成本（规则 4）**：重放时按 `(tradedAt, id)` 依次处理出库，每个所扣批次按 Q69 / Q87 计算这部分成本：扣完该批次 = 剩余成本；否则 剩余成本 × 扣除股数 ÷ 剩余股数，HALF_UP 到分。`soldCost` = 各部分之和；`realizedPnl` = 实收 − `soldCost`。所以修改批次来源的金额（只改金额 / 备注）是允许的，引用它的出库的成本、盈亏随之按比例变化。
- **批次描述 `<批次>`**：`<来源> <时间>`，来源为 `买入` / `转入` / `指派买入` / `行权买入`；时间为美东 `YYYY-MM-DD HH:mm`，转入只写日期 `YYYY-MM-DD`。例：`转入 2026-11-05`、`指派买入 2026-11-20 16:00`。时间取改动**之后**的值。
- **出库描述 `<出库>`**：
  - 卖出：`<美东时间> 卖出 <标的> <股数> 股`，如 `2026-11-24 10:00 卖出 QRTV 100 股`
  - call 被指派：`<美东时间> 被指派 <张数> 张 <合约>（交出 <股数> 股）`，如 `2026-11-25 16:00 被指派 3 张 QRTV 2026-12-18 7 C（交出 300 股）`
  - put 行权：`<美东时间> 行权 <张数> 张 <合约>（交出 <股数> 股）`，如 `2026-11-25 16:00 行权 1 张 QRTV 2026-12-18 8 P（交出 100 股）`

---

#### 请求字段 `selectedLots`（新增卖出、被指派、行权、修改卖出共用）

```json
"selectedLots": [ { "tradeId": 2, "shares": 100 } ]
```

| 字段 | 类型 | 规则（400 `VALIDATION_ERROR`，`details[].field` 如下） |
|------|------|------|
| `selectedLots` | array \| null | 不带或 `null` = FIFO 模式（与现在相同）。带了 = 指定批次模式。空数组 → field `selectedLots`，`请至少选择一个批次`；超过 1000 项 → `最多选择 1000 个批次` |
| `selectedLots[i]` | object | `null` → field `selectedLots[0]`，`批次不能为空` |
| `selectedLots[i].tradeId` | number | 缺失、`null` 或 ≤ 0 → field `selectedLots[0].tradeId`，`批次必须是股票记录 id`；不是整数 → 400 `BAD_REQUEST` |
| `selectedLots[i].shares` | number | 扣除股数，整数 1–10000000：`扣除股数不能为空`、`扣除股数必须是正整数`（0、负数、`1.5`）、`扣除股数过大`；不是数字 → 400 `BAD_REQUEST` |

前端"指定批次"模式下空输入框 = 不扣，不放进数组；合计为 0（一个都没填）时不提交。

#### 所选批次校验（`STOCK_LOTS_INVALID`，422）

在原持股检查（Q15，`SHARES_INSUFFICIENT`）之后、覆盖检查（`COVERAGE_INSUFFICIENT`）之前。按下列顺序，每项按 `selectedLots` 的顺序逐个检查，报告第一个问题（`<时间名>` 为 `成交时间` / `指派时间` / `行权时间`，时间为美东 `YYYY-MM-DD HH:mm`）：

| # | 情况 | `message` |
|---|------|-----------|
| a | 不是本账户该标的的批次（不存在、属于别的账户、别的标的、或是出库记录） | `所选批次 #9 不是 QRTV 在本账户的股票批次`（只给 id，不透露别的账户的内容） |
| b | 重复 | `所选批次（指派买入 2026-11-20 16:00）重复选择` |
| c | 在出库时点还不存在 | `所选批次（指派买入 2026-11-20 16:00）在成交时间 2026-11-20 10:00 还不存在` |
| d | 超过出库时点的剩余股数 | `所选批次（指派买入 2026-11-20 16:00）只剩 300 股，不能扣 301 股`（已被更早出库扣完时 `只剩 0 股`） |
| e | 合计 ≠ 出库股数 | `所选批次合计 200 股，需要 300 股` |

"剩余股数"是该批次在出库时点（按保存值重放更早的出库后）的剩余，**不扣除**之后的出库已保存的股数——选到之后出库要用的股数会在下一步（之后的出库）被拒，文案见「重放」。

---

#### `GET /api/stock-trades/lot-choices`（新）

新出库表单的可选批次：股票卖出（录入股票交易页、持仓页"卖出"）、空头 call 被指派对话框、多头 put 行权对话框。只读。

| query 参数 | 必填 | 规则 |
|------------|------|------|
| `symbol` | 是 | 规范化与校验同 FEAT-011：`标的不能为空`、`标的只能包含字母、数字和点`、`标的最多 10 个字符`（400 `VALIDATION_ERROR`） |
| `tradedAtLocal` | 是 | 出库的美东本地时间（格式同 FEAT-001）。卖出 = 成交时间；被指派 / 行权 = `<日期>T16:00`。缺失 → 400 `VALIDATION_ERROR`（`成交时间不能为空`）；无法解析 → 400 `BAD_REQUEST`（field `tradedAtLocal`）。不检查是否晚于当前时间 |

计算：把一个"新出库"放在该标的历史中 `tradedAtLocal` 时点、同一时间已有记录之后，按保存值重放之前的出库，列出此时剩余股数 > 0 的批次，按 `(tradedAt, id)` 升序（FIFO 顺序）。

响应 `200 OK`（验收 1，场景 Q：T1 = 股票记录 #1，A1 = #2）：

```json
{
  "symbol": "QRTV",
  "sellTradeId": null,
  "lotMode": null,
  "tradedAt": "2026-11-24T15:00:00Z",
  "tradedAtLocal": "2026-11-24T10:00:00",
  "lots": [
    {
      "tradeId": 1,
      "type": "TRANSFER_IN",
      "tradedAt": "2026-11-05T05:00:00Z",
      "tradedAtLocal": "2026-11-05T00:00:00",
      "tradeDate": "2026-11-05",
      "remainingShares": 300,
      "remainingCost": "4314.00",
      "costPerShare": "14.3800",
      "fifoDefault": true,
      "selectedShares": null
    },
    {
      "tradeId": 2,
      "type": "ASSIGN_BUY",
      "tradedAt": "2026-11-20T21:00:00Z",
      "tradedAtLocal": "2026-11-20T16:00:00",
      "tradeDate": null,
      "remainingShares": 300,
      "remainingCost": "1764.00",
      "costPerShare": "5.8800",
      "fifoDefault": false,
      "selectedShares": null
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `symbol` | string | 规范化后的标的 |
| `sellTradeId` | number \| null | 只有 `/{id}/lot-choices`：被修改的卖出 id；这里为 `null` |
| `lotMode` | string \| null | 只有 `/{id}/lot-choices`：该卖出当前保存的模式；这里为 `null` |
| `tradedAt` / `tradedAtLocal` | string | 计算所用的出库时点 |
| `lots[]` | array | 该时点剩余股数 > 0 的批次，FIFO 顺序。没有时 `[]` |
| `lots[].tradeId` | number | 批次来源股票记录 id（请求 `selectedLots[].tradeId` 用它） |
| `lots[].type` | string | `BUY` / `TRANSFER_IN` / `ASSIGN_BUY` / `EXERCISE_BUY`（页面 `买入` / `转入` / `指派买入` / `行权买入`） |
| `lots[].tradedAt` / `tradedAtLocal` | string | 批次时间（转入为该日美东 00:00） |
| `lots[].tradeDate` | string \| null | 转入的日期，否则 `null`（页面转入只显示日期） |
| `lots[].remainingShares` | number | 该时点剩余股数 |
| `lots[].remainingCost` | string | 该时点剩余成本，scale 2 |
| `lots[].costPerShare` | string | `remainingCost ÷ remainingShares`，HALF_UP 4 位（Q88），仅显示 |
| `lots[].fifoDefault` | boolean | 第一个（最早）批次为 `true`，其它 `false`（页面标"FIFO 默认"） |
| `lots[].selectedShares` | number \| null | 只有 `/{id}/lot-choices`：本卖出当前从该批次扣的股数，没扣为 `null`；这里恒为 `null` |

不带未实现盈亏（Q300）。

错误：参数问题 → 400（见上）；`X-Account-Id: ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`。

#### `GET /api/stock-trades/{id}/lot-choices`（新）

修改股票卖出表单的可选批次（Q301）：把本卖出从重放中拿掉后，在本卖出的出库时点（`(新时间, 本记录 id)`）列出剩余股数 > 0 的批次。

| query 参数 | 必填 | 规则 |
|------------|------|------|
| `tradedAtLocal` | 否 | 表单改了成交时间时传新值；不传 = 本卖出当前时间。无法解析 → 400 `BAD_REQUEST` |

响应同上，`sellTradeId` = `id`，`lotMode` = 当前保存的模式，`lots[].selectedShares` = 当前所扣股数。时间改动后本卖出当前所扣批次若在新时点不存在，就不在列表里（前端去掉它的股数）。

例（验收 8：第 3 条的卖出 = #3，当前 FIFO 扣 T1 100 股）：`GET /api/stock-trades/3/lot-choices` →
```json
{
  "symbol": "QRTV",
  "sellTradeId": 3,
  "lotMode": "FIFO",
  "tradedAt": "2026-11-24T15:00:00Z",
  "tradedAtLocal": "2026-11-24T10:00:00",
  "lots": [
    { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-11-05T05:00:00Z", "tradedAtLocal": "2026-11-05T00:00:00",
      "tradeDate": "2026-11-05", "remainingShares": 300, "remainingCost": "4314.00", "costPerShare": "14.3800",
      "fifoDefault": true, "selectedShares": 100 },
    { "tradeId": 2, "type": "ASSIGN_BUY", "tradedAt": "2026-11-20T21:00:00Z", "tradedAtLocal": "2026-11-20T16:00:00",
      "tradeDate": null, "remainingShares": 300, "remainingCost": "1764.00", "costPerShare": "5.8800",
      "fifoDefault": false, "selectedShares": null }
  ]
}
```

错误：`id` 不是整数 → 400 `BAD_REQUEST`；不存在 / 别的账户 → 404 `NOT_FOUND`（`Stock trade 99 not found`）；不是 `SELL`（含 `ASSIGN_SELL` / `EXERCISE_SELL`，Q299）→ 422 `BUSINESS_RULE_VIOLATION`（`只有股票卖出可以修改所选批次`）；`ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`。

---

#### `POST /api/stock-trades`（变化）

`SELL` 请求体可带 `selectedLots`（验收 2）：

```json
{
  "type": "SELL",
  "symbol": "QRTV",
  "selectedLots": [ { "tradeId": 2, "shares": 100 } ],
  "amount": "700.00",
  "tradedAtLocal": "2026-11-24T10:00",
  "note": null
}
```

| 字段 | 规则 |
|------|------|
| `selectedLots` | 见上。只有 `SELL` 可带：`BUY` / `TRANSFER_IN` 带了非 `null` → 400 `VALIDATION_ERROR`，field `selectedLots`，`只有卖出可以选择批次` |
| `shares` | FIFO 模式：必填（同 FEAT-011）。指定批次模式：可省略（= 所选批次股数之和）；带了且 ≠ 之和 → 422 `STOCK_LOTS_INVALID`（`所选批次合计 200 股，需要 300 股`） |

检查顺序（FEAT-011 / FEAT-039，插入第 3 步；任一失败整笔拒绝、什么都不写）：
1. 字段 → 400
2. 持股（本笔，Q15）→ 422 `SHARES_INSUFFICIENT`（不变）
3. **所选批次 a–e**（指定批次模式）→ 422 `STOCK_LOTS_INVALID`。FIFO 模式：从成交时点剩余的最早批次开始扣（不排除之后出库已保存的股数）
4. 之后的出库（补录）：持股（原文案，不变）→ 所扣批次（见「重放」）→ 422 `SHARES_INSUFFICIENT` / `STOCK_LOTS_INVALID`
5. E2（`SELL`）→ E3（补录）→ 422 `COVERAGE_INSUFFICIENT`（不变）
6. 现金（`BUY`）→ 422 `CASH_INSUFFICIENT`（不变）

两种模式都把最终所扣批次保存下来。响应 `201 Created`：股票记录的表示（新增 `lotMode`，见下）。验收 2（场景 Q，本卖出为股票记录 #3、流水 #5）：

```json
{
  "accountId": 2,
  "accountName": "甲",
  "id": 3,
  "type": "SELL",
  "symbol": "QRTV",
  "shares": 100,
  "amount": "700.00",
  "cashChange": "700.00",
  "pricePerShare": "7.0000",
  "tradedAt": "2026-11-24T15:00:00Z",
  "tradedAtLocal": "2026-11-24T10:00:00",
  "tradeDate": null,
  "note": null,
  "ledgerEntryId": 5,
  "createdAt": "2026-11-25T22:30:00Z",
  "hasAuditLog": false,
  "soldCost": "588.00",
  "realizedPnl": "112.00",
  "lotMode": "SPECIFIED",
  "soldLots": [
    {
      "tradeId": 2,
      "type": "ASSIGN_BUY",
      "tradedAt": "2026-11-20T21:00:00Z",
      "tradedAtLocal": "2026-11-20T16:00:00",
      "tradeDate": null,
      "shares": 100,
      "cost": "588.00"
    }
  ],
  "assignmentTradeId": null,
  "exerciseTradeId": null,
  "editable": true,
  "deletable": true
}
```

之后：现金汇总 `8981.00 / 0.00 / 8981.00`；`GET /api/stock-positions` QRTV `shares` 500，`lots` 为 #1 300 股 `4314.00`、#2 200 股 `1176.00`。

验收 3（不带 `selectedLots`、`shares: 100`）：`lotMode` `"FIFO"`，`soldLots` 为 #1 `TRANSFER_IN` 100 股 `"1438.00"`，`soldCost` `"1438.00"`，`realizedPnl` `"-738.00"`；批次剩 #1 200 股 `2876.00`、#2 300 股 `1764.00`。

错误示例（验收 6，场景 Q；乙的转入 = 股票记录 #9）：

| 请求（甲，`SELL`） | 结果 |
|-------------------|------|
| `selectedLots: [{2, 100}]`，`tradedAtLocal: 2026-11-20T10:00` | 422 `STOCK_LOTS_INVALID`：`所选批次（指派买入 2026-11-20 16:00）在成交时间 2026-11-20 10:00 还不存在` |
| `selectedLots: [{2, 301}]`，2026-11-24 10:00 | 422 `STOCK_LOTS_INVALID`：`所选批次（指派买入 2026-11-20 16:00）只剩 300 股，不能扣 301 股` |
| `selectedLots: [{1, 300}, {2, 100}]`，2026-11-24 10:00 | 批次通过，E2 → 422 `COVERAGE_INSUFFICIENT`：`卖出 400 股超过可用股数 300 股（持有 600 股，其中 300 股被 call 覆盖），请先平掉对应的 call` |
| `selectedLots: [{9, 100}]` | 422 `STOCK_LOTS_INVALID`：`所选批次 #9 不是 QRTV 在本账户的股票批次` |
| `selectedLots: [{2, 50}, {2, 50}]` | 422 `STOCK_LOTS_INVALID`：`所选批次（指派买入 2026-11-20 16:00）重复选择` |
| `selectedLots: []` | 400 `VALIDATION_ERROR`，`details`：`[{ "field": "selectedLots", "message": "请至少选择一个批次" }]` |
| `selectedLots: [{2, 100}]`，`shares: 300` | 422 `STOCK_LOTS_INVALID`：`所选批次合计 100 股，需要 300 股` |

```json
{
  "code": "STOCK_LOTS_INVALID",
  "message": "所选批次（指派买入 2026-11-20 16:00）在成交时间 2026-11-20 10:00 还不存在",
  "status": 422,
  "path": "/api/stock-trades",
  "timestamp": "2026-11-25T22:30:00Z",
  "details": []
}
```

#### `PUT /api/stock-trades/{id}`（`SELL` 的变化，Q301）

```json
{
  "lotMode": "SPECIFIED",
  "selectedLots": [ { "tradeId": 2, "shares": 100 } ],
  "amount": "700.00",
  "tradedAtLocal": "2026-11-24T10:00",
  "note": null
}
```

| 字段 | 必填 | 规则 |
|------|------|------|
| `lotMode` | 否 | `FIFO` / `SPECIFIED`；其它值 → 400 `BAD_REQUEST`（field `lotMode`）。只有 `SELL` 可带（`BUY` / `TRANSFER_IN` 带了非 `null` → 400 `VALIDATION_ERROR`，field `lotMode`，`只有卖出可以选择批次`；`selectedLots` 同） |
| `selectedLots` | 见下 | 字段规则同新增 |
| `shares` | 见下 | 字段规则同 FEAT-011 |

所扣批次按下表决定（前端修改对话框总是带 `lotMode`）：

| 请求 | 所扣批次 |
|------|---------|
| `lotMode: "SPECIFIED"`，或不带 `lotMode` 而 `selectedLots` 非 `null` | 整体替换为 `selectedLots`；`shares` 可省略（= 之和），带了且 ≠ 之和 → `STOCK_LOTS_INVALID`（e）。`lotMode: "SPECIFIED"` 而 `selectedLots` 缺失 / `null` → 400 `VALIDATION_ERROR`，field `selectedLots`，`请至少选择一个批次` |
| `lotMode: "FIFO"` | `shares` 必填；按修改后的时间、股数从当时剩余的最早批次重新扣（同新增 FIFO）。带了非 `null` 的 `selectedLots` → 400 `VALIDATION_ERROR`，field `selectedLots`，`按 FIFO 时不能指定批次` |
| 都不带（旧客户端） | `shares` 必填（同 FEAT-011）。股数与原记录相同 → **保留**保存的所扣批次与模式（改时间时按新时间校验）；股数变了：原记录 `FIFO` → 按新时间、股数重新 FIFO 扣；原记录 `SPECIFIED` → 422 `STOCK_LOTS_INVALID`（`所选批次合计 100 股，需要 150 股`） |

检查顺序（FEAT-011 / FEAT-039）：请求体 400 → 404 → 按原类型的必填 / 时间 400 → 标的或类型不同 422 → 没有修改 422 → 持股（被修改的卖出本身）→ **所选批次 a–e（被修改的卖出本身，`<时间名>` 为修改后的成交时间）** → 其它出库（持股 → 所扣批次，`修改后，…` 文案）→ E2 → E3 → 现金。`NO_CHANGES` 比较时所扣批次按 `(tradeId, shares)` 集合比较、`lotMode` 也比较（FIFO 模式请求重新扣出的批次与模式都和原来相同 → 没有修改）。

响应 `200 OK`。验收 8（第 3 条之后，#3 当前 FIFO 扣 #1 100 股）：上面的请求 → `lotMode` `"SPECIFIED"`、`soldLots` 为 #2 100 股 `"588.00"`、`realizedPnl` `"112.00"`、`hasAuditLog` `true`；批次剩 #1 300 股 `4314.00`、#2 200 股 `1176.00`；现金汇总不变 `8981.00 / 0.00 / 8981.00`。

**审计**（`GET /api/audit-log`，`objectType` `STOCK_TRADE`）：`SELL` 的 `before` / `after` 新增 `lotMode` 和 `selectedLots`（按批次 `(tradedAt, id)` 顺序；每项 `tradeId`、`type`、`tradedAt`、`tradedAtLocal`、`tradeDate`、`shares`；不含成本）。所扣批次或模式变化时 `changes` 多一项（排在最前）：

```json
{
  "field": "selectedLots",
  "label": "被卖出批次",
  "before": "转入 2026-11-05 100 股（FIFO）",
  "after": "指派买入 2026-11-20 16:00 100 股（指定）",
  "text": "被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）"
}
```

多个批次用 `、` 连接、模式标在最后，如 `转入 2026-11-05 300 股、指派买入 2026-11-20 16:00 100 股（指定）`。删除卖出的 `before` 也带 `lotMode` / `selectedLots`。本需求之前写入的审计没有这两个字段，原样返回、不补写。`sideEffects` 规则不变（FEAT-041 / 014：使某条 call `ASG` / put `EXR` 的交出成本变化时写入；现在只有改批次来源金额才会变）。

#### `DELETE /api/stock-trades/{id}`

删除卖出：它保存的所扣批次一起删除，这些股数恢复为持仓（之后的出库仍扣保存的批次，不会因此失败）。删除批次来源（`BUY` / `TRANSFER_IN`）：之后引用它的出库 → 持股（原文案）→ 所扣批次：`删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 买入 2026-11-03 10:00 已被删除` → 422 `STOCK_LOTS_INVALID`。

---

#### 重放：之后的出库（补录 / 修改 / 删除，规则 6）

该标的股票按 `(tradedAt, id)` 重放；每个已有出库依次检查：
1. 持股（Q15，FEAT-011 / 041 / 014 原文案、原 code `SHARES_INSUFFICIENT`，不变）
2. 保存的所扣批次（按批次顺序逐个）→ 422 `STOCK_LOTS_INVALID`，格式 `<动作>后，<出库> 选中的批次 <批次> <原因>`，`<动作>` 为 `补录` / `修改` / `删除`（被指派 / 行权的新增也是 `补录`）：
   - 批次来源被删除（含删除生成 `ASSIGN_BUY` / `EXERCISE_BUY` 的被指派 / 行权）：`已被删除`
   - 批次时间改到出库之后（或同一时间但录入更晚）：`当时还不存在`
   - 当时剩余股数不够（批次股数被改小、或被更早的出库扣掉）：`当时只剩 50 股`

一次改动造成多处违规时，按重放顺序报告第一处。新的 FIFO 出库严格从最早批次扣，扣到之后出库已保存的股数时，同样由这一步拒绝。

结果：
- 补录**批次**（买入、转入、put 被指派、call 行权，任何时间）不改变已有出库的所扣批次、成本、盈亏。
- 修改批次来源的时间 / 股数：使引用它的出库不成立 → 拒绝；否则允许，引用它的出库所扣不变（Q296；FEAT-011 验收 8 改转入日期的结果因此改变，见需求验收 9）。只改金额 / 备注总是允许，成本按比例随之变。
- 修改 / 删除出库：只影响它自己保存的所扣批次。

验收 7（场景 Q0 + S = 股票记录 #3，指定 #2 100 股）：
- 补录 `SELL`、`selectedLots: [{2, 250}]`、`"1500.00"`、2026-11-21 10:00 → 422 `STOCK_LOTS_INVALID`：`补录后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 当时只剩 50 股`
- `DELETE /api/option-trades/2`（2026-11-20 的被指派）→ 422 `STOCK_LOTS_INVALID`：`删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 已被删除`
- 补录 `TRANSFER_IN` 100 股、`"1000.00"`、`tradeDate: 2026-11-01` → 201；`GET /api/stock-trades/3` 仍 `soldLots` 为 #2 100 股 `"588.00"`、`realizedPnl` `"112.00"`、`lotMode` `"SPECIFIED"`

---

#### `POST /api/option-trades/assignments`（空头 call，变化）

请求体可带 `selectedLots`（验收 4）：

```json
{
  "symbol": "QRTV",
  "expirationDate": "2026-12-18",
  "strike": "7",
  "optionType": "CALL",
  "contracts": 3,
  "assignmentDate": "2026-11-25",
  "assignmentFee": "0.00",
  "selectedLots": [ { "tradeId": 2, "shares": 300 } ],
  "note": null
}
```

- `selectedLots` 字段规则同上；`optionType: "PUT"`（put 被指派是买入股票）带了非 `null` → 400 `VALIDATION_ERROR`，field `selectedLots`，`被指派 put 是买入股票，不能选择批次`。
- 需要股数 = `contracts × multiplier`（multiplier 取持仓的）。
- 检查顺序（FEAT-041 + FEAT-039）：1–7 不变 → 8 持股（本次）→ **8a 所选批次 a–e（`<时间名>` = `指派时间`）**；FIFO 模式从指派时点剩余的最早批次扣 → 8b 之后的出库（持股 → 所扣批次，`补录后，…`）→ E3（被指派）→ 现金。

响应 `201 Created`（场景 Q 从空库录入：入金流水 #1；T1 = 股票 #1；STO 6 P = 期权 #1、流水 #2；被指派 6 P = 期权 #2、流水 #3、A1 = 股票 #2；STO 7 C = 期权 #3、流水 #4）：

```json
{
  "accountId": 2,
  "accountName": "甲",
  "id": 4,
  "symbol": "QRTV",
  "expirationDate": "2026-12-18",
  "strike": "7",
  "optionType": "CALL",
  "action": "ASG",
  "contracts": 3,
  "multiplier": 100,
  "netAmount": "0.00",
  "tradedAt": "2026-11-25T21:00:00Z",
  "tradedAtLocal": "2026-11-25T16:00:00",
  "cashChange": "2100.00",
  "frozenChange": "0.00",
  "contractLabel": "QRTV 2026-12-18 7 C",
  "note": null,
  "ledgerEntryId": 5,
  "createdAt": "2026-11-25T22:30:00Z",
  "coveredLots": [
    { "tradeId": 3, "action": "STO", "tradedAt": "2026-11-23T15:00:00Z", "tradedAtLocal": "2026-11-23T10:00:00",
      "contracts": 3, "netAmount": "45.00", "frozen": "0.00" }
  ],
  "realizedPnl": "0.00",
  "hasAuditLog": false,
  "expiredDirection": null,
  "assignment": {
    "assignmentDate": "2026-11-25",
    "assignmentFee": "0.00",
    "premium": "45.00",
    "shares": 300,
    "purchaseAmount": null,
    "stockCost": null,
    "stockCostPerShare": null,
    "saleAmount": "2100.00",
    "proceeds": "2145.00",
    "soldCost": "1764.00",
    "stockRealizedPnl": "381.00",
    "lotMode": "SPECIFIED",
    "soldLots": [
      { "tradeId": 2, "type": "ASSIGN_BUY", "tradedAt": "2026-11-20T21:00:00Z", "tradedAtLocal": "2026-11-20T16:00:00",
        "tradeDate": null, "shares": 300, "cost": "1764.00" }
    ],
    "stockTradeId": 3
  },
  "exercise": null
}
```

之后现金汇总 `10381.00 / 0.00 / 10381.00`；QRTV 剩 #1 300 股 `4314.00`（`averageCost` `"14.3800"`）。不带 `selectedLots`（验收 4 And）：`lotMode` `"FIFO"`、`soldLots` 为 #1 `TRANSFER_IN` 300 股 `"4314.00"`、`soldCost` `"4314.00"`、`stockRealizedPnl` `"-2169.00"`；剩 #2 300 股 `1764.00`。

验收 6 最后一项：`selectedLots: [{2, 200}]`、3 张 → 422 `STOCK_LOTS_INVALID`：`所选批次合计 200 股，需要 300 股`。

`assignment.lotMode`：call 为 `"FIFO"` / `"SPECIFIED"`，put 为 `null`。`assignment.soldLots` = 保存的所扣批次（按批次 `(tradedAt, id)` 顺序）。被指派仍不能修改（`ASSIGNMENT_NOT_EDITABLE`，Q299）；选错删除后重记。

#### `POST /api/option-trades/exercises`（多头 put，变化）

请求体可带 `selectedLots`，规则同被指派；`optionType: "CALL"` 带了非 `null` → 400 `VALIDATION_ERROR`，field `selectedLots`，`行权 call 是买入股票，不能选择批次`。检查顺序（FEAT-014）：1–7 不变 → 8 持股（本次）→ **8a 所选批次 a–e（`<时间名>` = `行权时间`）** → 8b 之后的出库（持股 → 所扣批次）→ 9 可用股数（Q113）→ 10 E3 → 11 现金。

验收 5（场景 Q + BTO 1 张 QRTV 2026-12-18 8 P 实付 60.00 = 期权 #4，2026-11-24 10:00）：`{"symbol": "QRTV", "expirationDate": "2026-12-18", "strike": "8", "optionType": "PUT", "contracts": 1, "exerciseDate": "2026-11-25", "exerciseFee": "0.00", "selectedLots": [{"tradeId": 2, "shares": 100}], "note": null}` → 201，`exercise`：`saleAmount` `"800.00"`、`proceeds` `"740.00"`、`soldCost` `"588.00"`、`stockRealizedPnl` `"152.00"`、`lotMode` `"SPECIFIED"`、`soldLots` 为 #2 100 股 `"588.00"`；现金汇总 `9021.00 / 0.00 / 9021.00`；剩 #1 300 股、#2 200 股 `1176.00`。

`exercise.lotMode`：put 为 `"FIFO"` / `"SPECIFIED"`，call 为 `null`。行权仍不能修改（`EXERCISE_NOT_EDITABLE`）。

#### `DELETE /api/option-trades/{id}`（`ASG` / `EXR`）

- 删除 call `ASG` / put `EXR`：生成的 `ASSIGN_SELL` / `EXERCISE_SELL` 的所扣批次一起删除（股数恢复为持仓）。审计 `before` 新增平铺的 `lotMode`、`selectedLots`（格式同股票卖出审计）。
- 删除 put `ASG` / call `EXR`：生成的 `ASSIGN_BUY` / `EXERCISE_BUY` 被之后出库选中 → 合约 → 持股 → **所扣批次**（`删除后，… 已被删除`）→ 覆盖 → 现金，见验收 7。

---

#### 表示的变化（查询）

| 位置 | 新字段 | 说明 |
|------|--------|------|
| 股票记录表示（`POST` / `PUT` 响应、`GET /api/stock-trades`、`/{id}`，含 `ALL` 列表） | `lotMode`（string \| null） | `SELL` / `ASSIGN_SELL` / `EXERCISE_SELL`：`"FIFO"` 或 `"SPECIFIED"`（页面 `FIFO` / `指定`）；其它类型 `null`。`ASSIGN_SELL` / `EXERCISE_SELL` 的值同所属被指派 / 行权 |
| 期权交易表示 `assignment` | `lotMode` | call：同上；put：`null` |
| 期权交易表示 `exercise` | `lotMode` | put：同上；call：`null` |
| `GET /api/closed-trades` 行 | `lotMode` | 股票行（`SELL` / `ASSIGN_SELL` / `EXERCISE_SELL`）同股票记录；期权行 `null` |

`soldLots`（含已平仓股票行的 `soldLots[].netAmount`）、`soldCost`、`realizedPnl`、`stockRealizedPnl`、`proceeds` 的字段与格式不变，值 = 按保存的所扣批次重放。`soldLots` 顺序：批次 `(tradedAt, id)` 升序。验收 10（第 2 条之后）：`GET /api/stock-trades` 该卖出行 `lotMode` `"SPECIFIED"`、`soldLots` #2 100 股 `"588.00"`；`GET /api/closed-trades` 该股票行 `lotMode` `"SPECIFIED"`、`soldLots` #2 100 股 `netAmount` `"-588.00"`；`ALL` 下同样（`accountName` `"甲"`）。

`GET /api/stock-positions`、FEAT-048 批次未实现盈亏：字段不变，按保存的所扣批次扣减后的剩余批次给出。

---

#### 迁移（规则 7、Q296 A）

- **`V20__stock_sell_lot.sql`**（新表，只新增）：
  ```sql
  CREATE TABLE stock_sell_lot (
      sell_trade_id BIGINT      NOT NULL,  -- stock_trade SELL / ASSIGN_SELL / EXERCISE_SELL
      lot_trade_id  BIGINT      NOT NULL,  -- stock_trade BUY / TRANSFER_IN / ASSIGN_BUY / EXERCISE_BUY
      account_id    BIGINT      NOT NULL,
      shares        INTEGER     NOT NULL,
      lot_mode      VARCHAR(10) NOT NULL,  -- same value on every row of one sell
      CONSTRAINT pk_stock_sell_lot PRIMARY KEY (sell_trade_id, lot_trade_id),
      CONSTRAINT ck_stock_sell_lot_shares CHECK (shares > 0 AND shares <= 10000000),
      CONSTRAINT ck_stock_sell_lot_mode CHECK (lot_mode IN ('FIFO', 'SPECIFIED')),
      CONSTRAINT fk_stock_sell_lot_sell FOREIGN KEY (sell_trade_id) REFERENCES stock_trade (id) ON DELETE CASCADE,
      CONSTRAINT fk_stock_sell_lot_lot FOREIGN KEY (lot_trade_id) REFERENCES stock_trade (id) ON DELETE CASCADE,
      CONSTRAINT fk_stock_sell_lot_account FOREIGN KEY (account_id) REFERENCES account (id)
  );
  CREATE INDEX ix_stock_sell_lot_lot ON stock_sell_lot (lot_trade_id);
  CREATE INDEX ix_stock_sell_lot_account ON stock_sell_lot (account_id);
  ```
  每个出库至少 1 行，各行 `shares` 之和 = 出库股数；模式存在行上（不改 `stock_trade`）。一个批次可被多个出库部分扣。删除出库时先删它的行；被选中的批次来源不能删（服务层先拒绝）。两个外键都是 `ON DELETE CASCADE`，以便测试清理 / e2e 重置直接 `DELETE FROM stock_trade`。
- **`V21__Backfill_stock_sell_lots`**（Flyway Java 迁移，`backend/src/main/java/db/migration/`）：对每个账户、每个标的，按 `(traded_at, id)` 读出全部股票记录，用**迁移类自带的**最小 FIFO（不调用应用的股票重放代码）：批次入队；每个出库从最早的剩余股数 > 0 的批次起扣，写入 `(sell_trade_id, lot_trade_id, account_id, shares, 'FIFO')`。某个出库扣不够（不应出现）→ 抛异常（迁移失败、应用不启动，用 Q60 的迁移前备份恢复）。
- 不修改任何已有表的行：`stock_trade`、`option_trade`、`cash_ledger_entry`、`audit_record` 的内容与 id 都不变；成本仍在读取时按 Q69 / Q87 计算，所以迁移前后每笔出库的所扣批次、成本、盈亏、现金、持仓完全一致（验收 9：FEAT-011 场景 S 的 S4 仍为转入 100 股 `750.00` + 买入 50 股 `375.16`、`realizedPnl` `"74.84"`、`lotMode` `"FIFO"`；之后把 S1 转入日期改为 2026-11-04 → 200，S4 不变）。
- Q60：有待执行迁移时先备份（备份名 `…-backup-before-V21-…`）。测试专用的失败迁移 `db/failing-migration/V20__simulated_failure.sql` 改名为 `V22__simulated_failure.sql`（`MigrationVersions` 自动取最大版本号）。
- 迁移测试（实现阶段）：同 `MigrationV18CloseLotsTest`，`target=19` 建库写入旧版本数据（多账户、多标的；跨批次卖出、部分扣、同一批次被多次部分扣；call `ASG` / put `EXR` 交股；`ASSIGN_BUY` / `EXERCISE_BUY` 批次被之后卖出用到；同一时间的批次与出库），升级后逐个接口比较 JSON（除新增 `lotMode` 字段外）完全相同，并检查 `stock_sell_lot` 的内容。
- e2e 重置按元数据自动包含新表（无环外键）。

#### 错误码

| code | HTTP | 何时 |
|------|------|------|
| `STOCK_LOTS_INVALID` | 422 | 新增 / 修改股票卖出、call 被指派、put 行权的所选批次不满足规则 3（a–e）；补录 / 修改 / 删除使某个已有出库保存的所扣批次不再成立（规则 6）。文案见上 |

其余错误码不变（`SHARES_INSUFFICIENT`、`COVERAGE_INSUFFICIENT`、`ASSIGNMENT_NOT_EDITABLE`、`EXERCISE_NOT_EDITABLE`、`STOCK_TRADE_FROM_ASSIGNMENT`、`STOCK_TRADE_FROM_EXERCISE` 照旧）。`ErrorCode` 新增 `STOCK_LOTS_INVALID`。

#### 已知限制
- 可选批次列表的"剩余股数"是出库时点的剩余，不扣除之后出库已保存的股数；选到那部分股数会在提交时被拒（指出之后那笔出库）。
- 验收 9 的"上线前数据"只能由后端迁移测试覆盖（e2e 无法用旧版本录入）。
