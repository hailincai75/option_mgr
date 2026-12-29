# FEAT-067 账户费用计入盈亏，不改净投入

> **FEAT-068 修订**：资金记录另有 `DIVIDEND`、`INTEREST`，五种类型可互改；`realizedPlusUnrealizedAfterFees` 改为包含股息和利息；下文 `breakdown` 的等式以 FEAT-068 为准。费用的规则不变。见 [FEAT-068.md](FEAT-068.md)。

需求：`docs/requirements/FEAT-067-account-fees-as-loss.md`；Q360 = A（只做费用）、Q361 = A（费用单独一行，不进已实现）、Q362 = A（不加标的）。标的和账户名均为虚构，数字与需求场景 F 一致。

**兼容性一览**

| 接口 | 变化 |
|------|------|
| `POST` / `PUT` / `DELETE /api/cash/transfers…`（[FEAT-007](FEAT-007.md)、[FEAT-005](FEAT-005.md)） | `type` 新取值 `FEE`。字段、规则、错误码不变 |
| `GET /api/cash/ledger` | `sourceType` 新取值 `FEE` |
| `GET /api/audit-log` | `objectType` 仍是 `CASH_TRANSFER`；快照的 `type` 可为 `FEE`，文案为"费用" |
| `GET /api/account-value-history`（[FEAT-064](FEAT-064.md)、[FEAT-066](FEAT-066.md)） | `summary.breakdown` 新增 `accountFees`。`netInvested` 不含费用 |
| `GET /api/pnl-summary`（[FEAT-008](FEAT-008.md)、[FEAT-063](FEAT-063.md)） | 新增 `accountFees`、`realizedPlusUnrealizedAfterFees` |
| `GET /api/dashboard`（[FEAT-008](FEAT-008.md)） | 新增 `accountFees` |
| 数据库 | 迁移 V27：只放宽 `cash_transfer.type` 的 CHECK，不改数据 |
| 其它接口、测试支持 | 不变 |
| MCP | 只改 `get_period_pnl` 的说明文字 |

- 没有新端点，没有新错误码。
- 没有费用记录时，已有字段的数字都不变，新字段都是 `null`。已有的出金不会自动转换。
- **符号**：录入和审计快照里的费用是正数（同出金）；流水和所有新增汇总字段是**负数**，前端直接显示，不取反、不相加。
- 三个接口的汇总字段都叫 `accountFees`，没有费用时都是 `null`（不是 `"0.00"`）。

---

## 资金记录

### `type` = `FEE`
`POST /api/cash/transfers` 和 `PUT /api/cash/transfers/{id}` 的 `type` 可取 `DEPOSIT`、`WITHDRAWAL`、`FEE`。`amount`、`occurredAtLocal`、`remark` 的规则和响应结构都不变。

| 类型 | 流水 `sourceType` | 流水 `amount` | 录入时检查现金 | 计入净投入 |
|------|------|------|------|------|
| `DEPOSIT` | `DEPOSIT` | + | 否 | 是 |
| `WITHDRAWAL` | `WITHDRAWAL` | − | 是 | 是 |
| `FEE` | `FEE` | − | 是 | **否** |

- 费用流水：`sourceId` = 资金记录 id，`frozenChange` `"0.00"`，`description` `null`，`hasAuditLog` 取资金记录的标记。单账户和 `ALL` 相同。
- 三种类型可以互相修改。记录 id、流水 id（录入顺序）不变，现有重放检查照旧。只改类型也算修改，不会返回 `NO_CHANGES`。
- 出金改为费用时，流水的时间和金额都不变，所以不会因现金不足被拒绝。入金改为费用会重新检查现金。
- `X-Account-Id: ALL` 的写请求照旧 400 `ALL_ACCOUNTS_READ_ONLY`。

**错误**：全部沿用现有错误码。

| 情况 | HTTP / code |
|------|------|
| 费用使本笔时点的可用现金不足 | 422 `CASH_INSUFFICIENT`：`可用现金不足：需要 1,119.36，可用 1,119.35` |
| 本笔够，之后某个时点变负 | 422 `CASH_INSUFFICIENT`：`可用现金不足：需要 …；2026-… 时可用现金将变为 −…` |
| 修改或删除后某个时点变负 | 422 `CASH_INSUFFICIENT`：`可用现金不足：修改后 …`（FEAT-005） |
| `type` 不是三个取值之一 | 400 `BAD_REQUEST`，`details[].field` = `type` |
| `type` 缺失、金额 ≤ 0、超过 2 位小数、时间晚于现在等 | 400 `VALIDATION_ERROR`，文案同 FEAT-007 |

### 旧客户端遇到 `FEE`
- FEAT-007 已规定不认识的 `sourceType` 原样显示，新增取值属于兼容变更。
- 升级时仍开着的旧页面：费用行显示 `FEE`，没有"修改"、"删除"、"历史"；审计页把费用写成"入金 #n"。刷新页面即可，数据不受影响。
- MCP 不读流水，也不录入资金记录，不受影响。

### 审计
`objectType` 仍为 `CASH_TRANSFER`，筛选不变。快照字段不变，`type` 是枚举名。
- `summary`：`费用 25.00`（取修改前的值；由出金改来的那条是 `出金 25.00`）。
- `changes`：`类型：出金 → 费用`。

### 示例：验收 1
场景 F 按表中顺序从空库录入：入金 #1（流水 1）、买入（流水 2）、STO（流水 3）、出金 1,000.00 为 #2（流水 4）、X 为 #3（流水 5）、BTC（流水 6）。

`PUT /api/cash/transfers/3`
```json
{ "type": "FEE", "amount": "25.00", "occurredAtLocal": "2026-12-15T11:00", "remark": "合股手续费" }
```
`200 OK`
```json
{
  "id": 3,
  "type": "FEE",
  "amount": "25.00",
  "occurredAt": "2026-12-15T16:00:00Z",
  "remark": "合股手续费",
  "ledgerEntryId": 5,
  "createdAt": "2026-12-15T16:05:00Z"
}
```
`GET /api/cash/ledger` 中的这一行：
```json
{
  "accountId": 1, "accountName": "测试甲", "id": 5, "occurredAt": "2026-12-15T16:00:00Z",
  "sourceType": "FEE", "sourceId": 3, "amount": "-25.00", "balanceAfter": "4124.35",
  "frozenChange": "0.00", "description": null, "remark": "合股手续费", "hasAuditLog": true
}
```
`GET /api/audit-log?objectType=CASH_TRANSFER&objectId=3` 的 `items[0]`：
```json
{
  "id": 1,
  "operatedAt": "2026-12-16T22:00:00Z",
  "operation": "UPDATE",
  "objectType": "CASH_TRANSFER",
  "objectId": 3,
  "summary": "出金 25.00",
  "before": { "id": 3, "type": "WITHDRAWAL", "amount": "25.00", "occurredAt": "2026-12-15T16:00:00Z", "occurredAtLocal": "2026-12-15T11:00:00", "remark": "合股手续费" },
  "after": { "id": 3, "type": "FEE", "amount": "25.00", "occurredAt": "2026-12-15T16:00:00Z", "occurredAtLocal": "2026-12-15T11:00:00", "remark": "合股手续费" },
  "changes": [ { "field": "type", "label": "类型", "before": "出金", "after": "费用", "text": "类型：出金 → 费用" } ],
  "sideEffects": [],
  "expirationAdjustment": null
}
```
`GET /api/account-value-history` 的 `points`（修改前 12-15、12-16 的 `netInvested` 都是 `"8975.00"`，`cumulativePnl` 是 `"-110.65"`、`"168.70"`；其它值相同）：
```json
[
  { "date": "2026-12-14", "status": "OK", "totalValue": "10049.35", "cash": "5149.35", "stockMarketValue": "5050.00",
    "optionMarketValue": "-150.00", "netInvested": "10000.00", "cumulativePnl": "49.35", "reasons": [] },
  { "date": "2026-12-15", "status": "OK", "totalValue": "8864.35", "cash": "4124.35", "stockMarketValue": "4900.00",
    "optionMarketValue": "-160.00", "netInvested": "9000.00", "cumulativePnl": "-135.65", "reasons": [] },
  { "date": "2026-12-16", "status": "OK", "totalValue": "9143.70", "cash": "4043.70", "stockMarketValue": "5100.00",
    "optionMarketValue": "0.00", "netInvested": "9000.00", "cumulativePnl": "143.70", "reasons": [] }
]
```

---

## `GET /api/account-value-history`

- `netInvested` = 入金 − 出金 + 股票转入总成本，**不含费用**。`totalValue` 因现金减少而减少，`cumulativePnl` = `totalValue` − `netInvested` 不变。
- 费用按 `occurredAt` 的美东日期归日。周末、休市日的费用进入下一个交易日的点；当天是缺口时，从下一个有总值的点体现。

### `summary.breakdown.accountFees`

| 字段 | 类型 | 说明 |
|------|------|------|
| `accountFees` | string \| null | "费用"行的合计列 = −（区间内费用之和）。区间内没有费用时 `null`（不显示这一行） |

- "区间内"同 FEAT-066：`from.date` < 美东日期 ≤ `to.date`。期初日当天的费用已含在期初，期末日当天的算。
- `stock`、`option` 不变。`total` 的 `realizedPnl`、`unrealizedPnl*` 仍只是股票 + 期权。
- 合计行：

```
total.pnl = rangePnl = stock.pnl + option.pnl + accountFees + pendingFraction + unclassified   （null 按 0 计）
```

### 核对（取代 FEAT-066 中的两个等式）
每个账户每个有总值的日子：

```
累计盈亏 = 股票累计已实现 + 期权累计已实现 + 股票未实现 + 期权未实现 − 待入账零股成本 − 累计费用
unclassified = rangePnl −（stock.pnl + option.pnl + accountFees + 待入账零股变化）
```

**费用取自另一个来源**，否则核对对费用没有意义：

| 一侧 | 取自 |
|------|------|
| 现金、净投入（得出 `rangePnl`） | `cash_ledger_entry`（现金 = 全部流水；净投入 = `DEPOSIT`、`WITHDRAWAL` 流水） |
| 累计费用（得出 `accountFees`） | `cash_transfer` 中 `type = 'FEE'` 的原始记录 |

若费用也从流水取，流水写错时两侧一起错，差额仍是 0。分开取以后，资金记录与流水的金额、日期或类型不一致都会出现"未归类差额"和 WARN 日志。例：记录已是 `FEE` 而流水仍是 `WITHDRAWAL`，净投入会多减 25.00，`unclassified` 为 `"25.00"`。正常数据总是 `null`。

### 示例：验收 2
`range=CUSTOM&startDate=2026-12-14&endDate=2026-12-16`，`rangePnl` 为 `"94.35"`（改之前 `"119.35"`）。`summary.breakdown`：
```json
{
  "from": { "date": "2026-12-14", "status": "OK", "totalValue": "10049.35", "netInvested": "10000.00", "cumulativePnl": "49.35" },
  "to": { "date": "2026-12-16", "status": "OK", "totalValue": "9143.70", "netInvested": "9000.00", "cumulativePnl": "143.70" },
  "change": { "totalValue": "-905.65", "netInvested": "-1000.00", "cumulativePnl": "94.35" },
  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "50.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "100.00", "pnl": "50.00" },
  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "0.65", "unrealizedPnlFrom": "-0.65", "unrealizedPnlTo": "0.00", "pnl": "69.35" },
  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "50.65", "unrealizedPnlFrom": "49.35", "unrealizedPnlTo": "100.00", "pnl": "94.35" },
  "accountFees": "-25.00",
  "pendingFraction": null,
  "unclassified": null
}
```

### 示例：验收 8（测试丙，与待入账零股同在）
12-15 ~ 12-16，`rangePnl` `"-81.00"`：
```json
{
  "from": { "date": "2026-12-15", "status": "OK", "totalValue": "2050.00", "netInvested": "2000.00", "cumulativePnl": "50.00" },
  "to": { "date": "2026-12-16", "status": "OK", "totalValue": "1969.00", "netInvested": "2000.00", "cumulativePnl": "-31.00" },
  "change": { "totalValue": "-81.00", "netInvested": "0.00", "cumulativePnl": "-81.00" },
  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-26.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "24.00", "pnl": "-26.00" },
  "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "0.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "0.00", "pnl": "0.00" },
  "total": { "realizedPnl": "0.00", "unrealizedPnlChange": "-26.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "24.00", "pnl": "-81.00" },
  "accountFees": "-15.00",
  "pendingFraction": "-40.00",
  "unclassified": null
}
```
12-15 ~ 12-18，`rangePnl` `"-28.00"`：
```json
{
  "from": { "date": "2026-12-15", "status": "OK", "totalValue": "2050.00", "netInvested": "2000.00", "cumulativePnl": "50.00" },
  "to": { "date": "2026-12-18", "status": "OK", "totalValue": "2022.00", "netInvested": "2000.00", "cumulativePnl": "22.00" },
  "change": { "totalValue": "-28.00", "netInvested": "0.00", "cumulativePnl": "-28.00" },
  "stock": { "realizedPnl": "1.00", "unrealizedPnlChange": "-14.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "36.00", "pnl": "-13.00" },
  "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "0.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "0.00", "pnl": "0.00" },
  "total": { "realizedPnl": "1.00", "unrealizedPnlChange": "-14.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "36.00", "pnl": "-28.00" },
  "accountFees": "-15.00",
  "pendingFraction": null,
  "unclassified": null
}
```

---

## `GET /api/pnl-summary`

新增两个顶层字段。其它字段的含义和数字不变：`closedCount`、`realizedPnlTotal`、`option`、`stock`、`bySymbol`、`byMonth`、`realizedPlusUnrealized` 都**不含**费用。

| 字段 | 类型 | 说明 |
|------|------|------|
| `accountFees` | string \| null | −（范围内费用之和）。范围 = `startDate` ~ `endDate`，按美东日期，两端都包含，可只传一端；都不传 = 全部时间 |
| `realizedPlusUnrealizedAfterFees` | string \| null | 扣除费用后合计 = `realizedPlusUnrealized.total` + `accountFees` |

| 请求 | `accountFees` | `realizedPlusUnrealizedAfterFees` |
|------|------|------|
| 不带日期，有费用 | 有值 | 有值 |
| 不带日期，没有费用 | `null` | `null` |
| 带任一日期，范围内有费用 | 有值 | `null` |
| 带任一日期，范围内没有费用 | `null` | `null` |

- 前端按"不为 `null` 就显示"处理，不需要另外判断日期。
- 范围内可以有费用而 `closedCount` 为 0：费用行照样要显示。
- `ALL`：两个字段都是各账户之和，不按账户分列。
- `realizedPlusUnrealizedAfterFees` 等于"账户表现"最后一点的累计盈亏，条件是：行情与该点收盘价相同、该点之后没有新记录、没有待入账零股、没有未计入的持仓（`unrealized.excludedLabel` 为 `null`）。

### 示例：验收 5
不带日期（完整响应）：
```json
{
  "startDate": null,
  "endDate": null,
  "closedCount": 1,
  "realizedPnlTotal": "68.70",
  "option": { "closedCount": 1, "realizedPnl": "68.70" },
  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
  "bySymbol": [
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "byMonth": [
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "unrealized": {
    "asOfDate": "2026-12-16",
    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "total": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "excludedLabel": null,
    "quotesLastSuccessAt": "2026-12-16T21:20:00Z",
    "quotesLastSuccessAtLocal": "2026-12-16T16:20:00"
  },
  "realizedPlusUnrealized": { "option": "68.70", "stock": "100.00", "total": "168.70" },
  "accountFees": "-25.00",
  "realizedPlusUnrealizedAfterFees": "143.70"
}
```
`?startDate=2026-12-15&endDate=2026-12-15`（`unrealized` 同上，省略）：
```json
{
  "startDate": "2026-12-15", "endDate": "2026-12-15",
  "closedCount": 0, "realizedPnlTotal": "0.00",
  "option": { "closedCount": 0, "realizedPnl": "0.00" },
  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
  "bySymbol": [], "byMonth": [],
  "realizedPlusUnrealized": null,
  "accountFees": "-25.00",
  "realizedPlusUnrealizedAfterFees": null
}
```
`?startDate=2026-12-16&endDate=2026-12-16`：`closedCount` 1、`realizedPnlTotal` `"68.70"`，两个新字段都是 `null`。

---

## `GET /api/dashboard`

| 字段 | 类型 | 说明 |
|------|------|------|
| `accountFees` | object \| null | 从来没有费用时 `null`（不显示这一行） |
| `accountFees.total` | string | −（全部费用之和） |
| `accountFees.currentMonth` | string | −（`currentMonth` 这个美东月内的费用之和）。本月没有、以前有时为 `"0.00"` |

`realizedPnl`、`currentMonthRealizedPnl` 不变。`ALL` 为各账户之和。

### 示例：验收 5
```json
{
  "asOfDate": "2026-12-16",
  "currentMonth": "2026-12",
  "cash": { "totalCash": "4043.70", "frozenCash": "0.00", "availableCash": "4043.70" },
  "realizedPnl": { "closedCount": 1, "total": "68.70" },
  "currentMonthRealizedPnl": { "closedCount": 1, "total": "68.70" },
  "positions": { "positionCount": 0, "frozenTotal": "0.00", "expiringWithin7DaysCount": 0, "expiredUnprocessedCount": 0 },
  "stockPositions": { "positionCount": 1 },
  "accountFees": { "total": "-25.00", "currentMonth": "-25.00" }
}
```

---

## MCP `get_period_pnl`
请求、返回、数字都不变（字段白名单，不会带出新字段）。说明在"不含股息、利息。"之后加一句：

> 不含账户费用，费用在网页的盈亏汇总和账户表现里看。

`mcp/README.md` 的同一节加同样的说明。已连接的客户端要重新构建并重连后才看到新说明。

---

## 验收数字核对

| 验收 | 核对 |
|------|------|
| 1 | 现金：10,000.00 − 5,000.00 + 149.35 = 5,149.35 → −1,000.00 − 25.00 = 4,124.35 → −80.65 = 4,043.70。总值 10,049.35 / 8,864.35 / 9,143.70，减净投入 10,000.00 / 9,000.00 / 9,000.00 = +49.35 / −135.65 / +143.70 |
| 2 | 50.00 + 69.35 − 25.00 = 94.35 = 143.70 − 49.35 |
| 3 | 12-15 ~ 12-16：143.70 + 135.65 = 279.35 = 股票 200.00 + 期权 79.35（68.70 + 10.65），`accountFees` `null`。X 移到 12-16：12-15 为 −110.65，143.70 + 110.65 = 254.35 = 279.35 − 25.00。12-14 ~ 12-16 仍为 94.35 |
| 4 | 改为 30.00：现金 4,038.70，总值 9,138.70，累计 +138.70。删除：现金 4,068.70，总值 9,168.70，累计 +168.70，区间 +119.35，`accountFees` `null` |
| 5 | 68.70 + 100.00 = 168.70；− 25.00 = 143.70 = 12-16 的累计盈亏 |
| 6 | 已平仓、按标的、按月、统计、持仓接口都不读资金记录，前后响应逐字相同 |
| 7 | 期初 12,049.35 / 12,000.00 / +49.35；期末 9,143.70 + 1,990.00 = 11,133.70 / 11,000.00 / +133.70。区间 84.35 = 50.00 + 69.35 − 35.00。盈亏汇总 168.70 − 35.00 = 133.70 |
| 8 | 12-16：现金 985.00 + 12 × 82.00 = 1,969.00，累计 −31.00；−26.00 − 15.00 − 40.00 = −81.00。12-18：现金 1,026.00 + 12 × 83.00 = 2,022.00，累计 +22.00；−13.00 − 15.00 = −28.00 |
| 9 | 可用 5,000.00 + 119.35 − 4,000.00 = 1,119.35。记 1,119.35 后总现金 4,000.00，可用 0.00 |

验收 10：X 仍为出金时，三个接口的新字段都是 `null`，其它字段与升级前相同。

---

## 数据库迁移

`V27__account_fee.sql`：
```sql
ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type;
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type
    CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE'));
```
- **不改任何数据**。新约束是旧约束的放宽，已有行一定满足。
- `cash_transfer.type`（VARCHAR 20）和 `cash_ledger_entry.source_type`（VARCHAR 40，没有 CHECK）够长，不改列。
- 迁移前照常自动备份（Q60）。
- 失败夹具现在占用 V27：`db/failing-migration/V27__simulated_failure.sql` 改名为 `V28__simulated_failure.sql`，并改文件里的注释。它的版本必须大于最新的正式迁移。
- **不能只换回旧程序**：旧程序不认识 `FEE`，读到费用记录会出错。要退回旧版本，须恢复 V27 之前的备份（会丢掉备份之后的录入），或先把所有费用改回出金。

---

## 实现时要一起改的位置

### "不是入金就是出金"的写法

后端：

| 位置 | 现在 | 改为 |
|------|------|------|
| `cash/domain/TransferType`、`CashSourceType` | 两个资金类型 | 加 `FEE`。`TransferType.signedAmount`（只有入金为正）对费用已正确 |
| `cash/service/CashTransferService.create` | 只在 `== WITHDRAWAL` 时检查现金 | 除 `DEPOSIT` 外都检查。**漏改会让费用绕过现金检查** |
| `cash/service/CashTransferEditService.TRANSFER_SOURCES` | 两种来源 | 加 `FEE`。**漏改时费用不能修改或删除（500）** |
| `cash/service/CashTransferEditService.typeLabel` | 不是入金就是"出金" | 三种，用穷尽的 `switch` |
| `cash/service/CashLedgerService.isTransfer` | 两种来源 | 加 `FEE`，否则"历史"不出现 |
| `performance/service/AccountValueHistoryService.load` | `DEPOSIT`、`WITHDRAWAL` 计入净投入 | **保持两种**，费用另从 `cash_transfer` 读 |

前端：

| 位置 | 现在 | 改为 |
|------|------|------|
| `components/cash/EditTransferModal.tsx` 初始值 | 不是出金就是入金 | 按 `sourceType` 取三种。**漏改会把费用保存成入金** |
| 同上，窗口标题、类型选项 | 不是入金就是"出金"；两项 | 三种 |
| `components/cash/CashTransferForm.tsx` 保存提示、类型选项 | 同上 | 三种，"费用已保存" |
| `components/cash/CashLedgerTable.tsx` `SOURCE_TYPE_LABELS`、`isTransfer` | 两种 | 加 `FEE` |
| `components/audit/AuditTable.tsx` `transferType`、`objectLabel` | 两种；不是出金就是"入金" | 三种 |
| `api/types.ts` `CashTransferType`、`CashSourceType` | 两种 | 加 `FEE`；新字段的类型 |

保存、修改、删除费用走现有的 `refreshAfterChange`，首页、盈亏汇总、账户表现已在其中，不需要新的刷新逻辑。

### 建议的 `data-testid`（前端和 qa 并行用）
`cash-transfer-type-fee`、`transfer-edit-type-fee`、`perf-breakdown-source-row-account-fees`、`pnl-account-fees`、`pnl-combined-after-fees`、`dashboard-account-fees-total`、`dashboard-account-fees-month`。

---

## 会受影响的旧测试

**新迁移（V27）**——把库退回旧版本再重跑的测试，必须先删掉 `flyway_schema_history` 里 V27 的行，否则 Flyway 把更早的待执行迁移当作乱序。约束不用还原，V27 可以重复执行。

| 测试 | 要改 | 谁 |
|------|------|----|
| `account/MigrationV24PremiumNotInStockCostTest` | 加 `UNDO_V27`；重跑数 3 → 4 | backend |
| `db/failing-migration`（`MigrationFromM1Test` 用） | V27 → V28 | backend |
| `systemtest/Feat024RollChainMigrationSystemTest` | 先撤销 V27 | qa |
| `systemtest/Feat051CloseLotsMigrationSystemTest` | `> 26` 的检查；先撤销 V27 | qa |
| `systemtest/Feat054StockLotsMigrationSystemTest` | `> 26` 的检查、最新版本 `"26"`；先撤销 V27 | qa |
| `systemtest/Feat061PremiumMigrationSystemTest` | 两处最新版本 `"26"`；两处撤销前先撤销 V27 | qa |

`MigrationV18CloseLotsTest` 不用改（没有新表、新列）。

**新字段和核对等式**

| 测试 | 要改 | 谁 |
|------|------|----|
| `performance/domain/RangeBreakdownTest`、`PerformanceDomainTest` | `AccountHistory` 的构造参数；每日等式加费用 | backend |
| `performance/web/AccountValueHistoryControllerTest` | `breakdown` 的完整 JSON 加 `accountFees: null` | backend |
| `systemtest/Feat063UnrealizedOnPnlSystemTest` | `pnl-summary` 顶层字段的完整列表加两个 | qa |
| `systemtest/Feat066RangePnlBreakdownSystemTestBase` | `BREAKDOWN_FIELDS` 加 `accountFees`；若用于有费用的账户，"合计行 = 各行之和"和 `pendingCost` 也要加费用 | qa |
| 前端 `PerformanceBreakdown.test.tsx` | 夹具加 `accountFees` | frontend |

**文案**（只在页面说明按需求改动后）

| 测试 | 断言的文案 |
|------|------|
| `e2e/tests/feat-064-account-value-history.spec.ts` | 图下说明全文 |
| `e2e/tests/feat-066-range-pnl-breakdown.spec.ts` | 区间盈亏问号说明 |
| `e2e/tests/feat-008-dashboard-pnl.spec.ts`、`feat-040-stock-pnl-in-summaries.spec.ts`、前端 `PnlSummaryPage.test.tsx` | 盈亏汇总页说明全文 |
| `e2e/support/fixtures.ts` | 类型参数、`chooseType`、保存提示都只有两种，要加 `FEE` |

MCP 现有测试断言的句子都保留，只需为新句子加一条。

---

## 后端实现要点
- `performance/domain`：`AccountHistory` 另收一组费用（时间、正数金额），累计成日终阶梯；`PnlParts` 加累计费用；`RangeBreakdown` 加费用，`total.pnl` 和 `unclassified` 按上面的等式。纯函数，不再取整。
- `pnl-summary`、`dashboard` 的费用合计也取自 `cash_transfer`，归日放在 domain（美东日期，与现有日期筛选等价），在各自已有的只读事务里查询。
- 费用不进 `PnlSummary`，因此统计、按标的、按月不会受影响。
- 测试：每条验收至少一个；另测三种类型互改、入金改费用被拒、周末费用、期初日 / 期末日边界、资金记录与流水不一致时出现未归类差额（domain 单元测试）、V27 前后数据不变且能写入 `FEE`。
