# FEAT-068 股息、利息计入盈利，不改净投入

需求：`docs/requirements/FEAT-068-dividends-interest-as-profit.md`；Q368 = A、Q369 = C、Q370 = A。做法与 [FEAT-067](FEAT-067.md)（费用）相同、方向相反。标的和账户名均为虚构，数字与需求场景 H 一致（现在 2026-12-29 10:05 美东）。按标的显示和 MCP 在 [FEAT-070](FEAT-070.md)。

**兼容性一览**

| 接口 | 变化 |
|------|------|
| `POST` / `PUT /api/cash/transfers…`（[FEAT-007](FEAT-007.md)、[005](FEAT-005.md)） | `type` 新取值 `DIVIDEND`、`INTEREST`；请求新增可选 `symbol`；响应新增 `symbol`、`occurredAtLocal` |
| `DELETE /api/cash/transfers/{id}` | 不变，两种新类型也可删除 |
| `GET /api/cash/ledger`（[FEAT-046](FEAT-046.md)） | `sourceType` 新取值 `DIVIDEND`、`INTEREST`；行新增 `symbol`、`occurredAtLocal` |
| `GET /api/audit-log` | 资金记录快照新增 `symbol`；`changes[].field` 新取值 `symbol` |
| `GET /api/account-value-history`（[FEAT-064](FEAT-064.md)、[066](FEAT-066.md)） | `summary.breakdown` 新增 `dividends`、`interest`；`netInvested` 不含股息、利息 |
| `GET /api/pnl-summary`（[FEAT-069](FEAT-069.md)） | 顶层和 `allTime` 都新增 `dividends`、`interest`；`allTime.beforeFees.pnl`、`allTime.total.pnl`、`realizedPlusUnrealizedAfterFees` 计入它们 |
| `GET /api/dashboard`（[FEAT-008](FEAT-008.md)） | 新增 `dividends`、`interest` |
| 数据库 | 迁移 V28，不改已有数据 |
| MCP、统计、已平仓、持仓、策略、展期链、测试支持 | 不变 |

- 没有新端点，没有新错误码。
- 没有股息和利息记录时，已有字段的值都不变，新的合计字段都是 `null`。已有的入金不会自动转换。
- **符号**：所有新的合计字段都是**正数**，不带 `+`；费用仍是负数。前端直接显示，不相加。
- **没有时**：合计字段一律 `null`，不是 `"0.00"`。唯一例外是首页的 `currentMonth`（以前有、本月没有时 `"0.00"`）。

---

## 资金记录

### 类型

| `type` = 流水 `sourceType` | 流水 `amount` | 录入时检查现金 | 计入净投入 | 可带 `symbol` |
|------|------|------|------|------|
| `DEPOSIT` | + | 否 | 是 | 否 |
| `WITHDRAWAL` | − | 是 | 是 | 否 |
| `FEE` | − | 是 | 否 | 否 |
| `DIVIDEND`（新） | + | 否 | **否** | **是，选填** |
| `INTEREST`（新） | + | 否 | **否** | 否 |

- `amount`（正数）、`occurredAtLocal`（实际到账时间）、`remark` 的规则不变。
- 五种类型可以互相修改。记录 id、流水 id（录入顺序）不变，重放检查照旧。
- `X-Account-Id: ALL` 的写请求照旧 400 `ALL_ACCOUNTS_READ_ONLY`。

### 请求字段 `symbol`

规范化和校验**复用现有代码** `trade/domain/Symbols`（`normalize`、`NORMALIZED_PATTERN`、`MAX_LENGTH`），与交易录入相同：去首尾空白、转大写、1–10 位字母、数字或点。不检查是否持有过。

"没带标的" = 字段缺省、`null`、空串或只有空白。

| 请求 | `symbol` 缺省 | `null` / 空串 / 空白 | 有值 |
|------|------|------|------|
| `POST`，`DIVIDEND` | 没有标的 | 没有标的 | 保存规范化后的值 |
| `PUT` 为 `DIVIDEND`，原来是股息 | **保持原来的标的** | **清空** | 改为新值 |
| `PUT` 为 `DIVIDEND`，原来是其它类型 | 没有标的 | 没有标的 | 保存 |
| `POST` / `PUT` 为其它类型 | 没有标的；原来是股息时清空 | 同左 | **400 拒绝** |

- `PUT` 其它字段仍是整体替换；只有 `symbol` 的缺省与 `null` 含义不同。这样不认识该字段的旧请求在改金额或备注时，不会悄悄清掉标的。
- 新前端：类型是股息时总是带 `symbol`（清空时带 `null`）；其它类型不带。
- 只改标的也算修改。规范化后与原值相同、其它字段也没变 → 422 `NO_CHANGES`（现有）。

### 响应新字段

| 字段 | 出现在 | 类型 | 说明 |
|------|------|------|------|
| `symbol` | 资金记录响应、流水行 | string \| null | 股息的标的。没有填、或其它来源（**包括期权和股票交易行**）都是 `null` |
| `occurredAtLocal` | 同上 | string | `occurredAt` 的美东本地时间 `YYYY-MM-DDTHH:mm:ss`，所有行都有值 |

- `occurredAtLocal` 供 FEAT-070 的 MCP 按美东日期查重，避免在 MCP 里换算时区。放在本需求，是为了流水和资金记录的响应只改一次。
- 股息、利息的流水行：`sourceId` = 资金记录 id，`frozenChange` `"0.00"`，`description` `null`，`hasAuditLog` 取资金记录的标记。
- 标的只存在资金记录上，流水表不存；查流水时按本页的 `sourceId` 一起取出（与 `hasAuditLog` 同一次查询）。单账户和 `ALL` 相同。

### 错误（全部是现有错误码）

| 情况 | HTTP / code | `details` 或文案 |
|------|------|------|
| 其它类型带了标的 | 400 `VALIDATION_ERROR` | `symbol`：`只有股息可以填标的`（只报这一条，不再检查标的格式） |
| 标的含其它字符，如 `ZE-XA` | 400 `VALIDATION_ERROR` | `symbol`：`标的只能包含字母、数字和点` |
| 标的超过 10 位 | 400 `VALIDATION_ERROR` | `symbol`：`标的最多 10 个字符` |
| `symbol` 不是字符串 | 400 `BAD_REQUEST` | `symbol` |
| `type` 不是五个取值之一 | 400 `BAD_REQUEST` | `type` |
| 金额 ≤ 0、超过 2 位小数、时间晚于现在等 | 400 `VALIDATION_ERROR` | 同 FEAT-007 |
| 改小、改类型、改时间或删除后某个时点现金为负 | 422 `CASH_INSUFFICIENT` | `可用现金不足：修改后 …` / `删除后 …`（FEAT-005） |

- 标的的两条错误与同一请求中其它字段的 `VALIDATION_ERROR` 一起返回。
- 入金、股息、利息三者互改，流水的时间和金额不变，不会因现金不足被拒绝。出金、费用改为股息或利息是增加现金，照常重放检查。

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "status": 400,
  "path": "/api/cash/transfers",
  "timestamp": "2026-12-29T15:05:00Z",
  "details": [ { "field": "symbol", "message": "只有股息可以填标的" } ]
}
```

### 审计
`objectType` 仍为 `CASH_TRANSFER`，筛选不变。

- **快照新字段 `symbol`**：排在 `type` 之后。本版本起写的资金记录快照**总有**这个键，没有标的时为 `null`。
- **旧审计记录不改**，快照里没有 `symbol` 键。读取时缺键与 `null` 同义，不要当成错误，也不要显示"undefined"。
- `summary`（取修改前的值）：`股息 ZEXA 45.00`；没有标的时 `股息 45.00`；`利息 3.20`。
- `changes`：类型、标的、金额、时间、备注的顺序。标的的一项 `field` `symbol`、`label` `标的`，空值显示为 `—`（现有写法）。股息改成其它类型时为 `标的：ZEXA → —`。

### 示例：验收 1
场景 H 按表中顺序从空库录入：入金 #1（流水 1）、买入（2）、STO（3）、X 为资金记录 #2（流水 4）、利息 #3（5）、费用 #4（6）、BTC（7）。

`PUT /api/cash/transfers/2`
```json
{ "type": "DIVIDEND", "symbol": "ZEXA", "amount": "45.00", "occurredAtLocal": "2026-12-21T11:00", "remark": "分红" }
```
`200 OK`
```json
{
  "id": 2,
  "type": "DIVIDEND",
  "symbol": "ZEXA",
  "amount": "45.00",
  "occurredAt": "2026-12-21T16:00:00Z",
  "occurredAtLocal": "2026-12-21T11:00:00",
  "remark": "分红",
  "ledgerEntryId": 4,
  "createdAt": "2026-12-21T16:05:00Z"
}
```
`GET /api/cash/ledger` 中的这一行：
```json
{
  "accountId": 1, "accountName": "测试甲", "id": 4,
  "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00",
  "sourceType": "DIVIDEND", "sourceId": 2, "symbol": "ZEXA", "amount": "45.00", "balanceAfter": "5194.35",
  "frozenChange": "0.00", "description": null, "remark": "分红", "hasAuditLog": true
}
```
`GET /api/audit-log?objectType=CASH_TRANSFER&objectId=2` 的 `items[0]`：
```json
{
  "id": 1,
  "operatedAt": "2026-12-29T15:05:00Z",
  "operation": "UPDATE",
  "objectType": "CASH_TRANSFER",
  "objectId": 2,
  "summary": "入金 45.00",
  "before": { "id": 2, "type": "DEPOSIT", "symbol": null, "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红" },
  "after": { "id": 2, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红" },
  "changes": [
    { "field": "type", "label": "类型", "before": "入金", "after": "股息", "text": "类型：入金 → 股息" },
    { "field": "symbol", "label": "标的", "before": "—", "after": "ZEXA", "text": "标的：— → ZEXA" }
  ],
  "sideEffects": [],
  "expirationAdjustment": null
}
```

---

## `GET /api/account-value-history`

- `netInvested` = 入金 − 出金 + 股票转入总成本，**不含股息、利息、费用**。`cumulativePnl` = `totalValue` − `netInvested`，算法不变。
- 按 `occurredAt` 的美东日期归日。周末、休市日或缺口日到账的，从下一个有总值的点体现（同费用）。

场景 H 的 `points`（只列三天；修改前 12-21、12-28 的 `netInvested` 是 `"10045.00"`，`cumulativePnl` 是 `"-20.65"`、`"146.90"`，其它值相同）：
```json
[
  { "date": "2026-12-18", "status": "OK", "totalValue": "10009.35", "cash": "5149.35", "stockMarketValue": "5000.00",
    "optionMarketValue": "-140.00", "netInvested": "10000.00", "cumulativePnl": "9.35", "reasons": [] },
  { "date": "2026-12-21", "status": "OK", "totalValue": "10024.35", "cash": "5194.35", "stockMarketValue": "4950.00",
    "optionMarketValue": "-120.00", "netInvested": "10000.00", "cumulativePnl": "24.35", "reasons": [] },
  { "date": "2026-12-28", "status": "OK", "totalValue": "10191.90", "cash": "5091.90", "stockMarketValue": "5100.00",
    "optionMarketValue": "0.00", "netInvested": "10000.00", "cumulativePnl": "191.90", "reasons": [] }
]
```

### `summary.breakdown` 新字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `dividends` | string \| null | "股息"行的合计列 = 区间内股息之和。没有时 `null`（不显示这一行） |
| `interest` | string \| null | "利息"行，同上 |

"区间内"同 FEAT-066：`from.date` < 美东日期 ≤ `to.date`。`stock`、`option` 和 `total` 的已实现、未实现各列都不变。以下等式取代 FEAT-067 的对应等式（`null` 按 0）：

```
total.pnl = rangePnl
          = stock.pnl + option.pnl + dividends + interest + accountFees + pendingFraction + unclassified

累计盈亏 = 股票累计已实现 + 期权累计已实现 + 股票未实现 + 期权未实现 − 待入账零股成本
         + 累计股息 + 累计利息 − 累计费用
```

核对的两侧仍取自不同来源：现金和净投入取自 `cash_ledger_entry`（净投入只取 `DEPOSIT`、`WITHDRAWAL`），股息、利息、费用取自 `cash_transfer`。例：记录已是 `DIVIDEND` 而流水仍是 `DEPOSIT`，净投入会多 45.00，`unclassified` 为 `"-45.00"` 并写 WARN。正常数据总是 `null`。

### 示例：验收 4
`range=CUSTOM&startDate=2026-12-18&endDate=2026-12-28`，`rangePnl` `"182.55"`（X 为入金时 `"137.55"`）。`summary.breakdown`：
```json
{
  "from": { "date": "2026-12-18", "status": "OK", "totalValue": "10009.35", "netInvested": "10000.00", "cumulativePnl": "9.35" },
  "to": { "date": "2026-12-28", "status": "OK", "totalValue": "10191.90", "netInvested": "10000.00", "cumulativePnl": "191.90" },
  "change": { "totalValue": "182.55", "netInvested": "0.00", "cumulativePnl": "182.55" },
  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "100.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "100.00", "pnl": "100.00" },
  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-9.35", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "0.00", "pnl": "59.35" },
  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "90.65", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "100.00", "pnl": "182.55" },
  "dividends": "45.00",
  "interest": "3.20",
  "accountFees": "-25.00",
  "pendingFraction": null,
  "unclassified": null
}
```

---

## `GET /api/pnl-summary`

`closedCount`、`realizedPnlTotal`、`option`、`stock`、`bySymbol`、`byMonth`、`monthSeries`、`symbolRanking`、`unrealized`、`realizedPlusUnrealized` 都**不含**股息、利息，不变。

### 顶层：所选范围内

| 字段 | 类型 | 说明 |
|------|------|------|
| `dividends` | string \| null | 范围内股息之和。范围同顶层 `accountFees`：美东日期，两端都包含，某端没有限制时不筛选；全部范围 = 全部时间 |
| `interest` | string \| null | 范围内利息之和，同上 |
| `realizedPlusUnrealizedAfterFees`（已有） | string \| null | **改为** `realizedPlusUnrealized.total` + 股息 + 利息 + `accountFees`。何时为 `null` 不变：带日期筛选、或从来没有费用 |

- 有股息但没有费用时 `realizedPlusUnrealizedAfterFees` 仍是 `null`，`realizedPlusUnrealized.total` 不含股息。**累计盈亏一律取 `allTime.total.pnl`**，不要用这两个旧字段推算。
- 顶层的"期初日当天也算"，`breakdown` 的"期初日当天不算"，所以同一范围两处可以不同（验收 5），这是预期结果。

### `allTime`：任何范围下都是全部时间

| 字段 | 类型 | 说明 |
|------|------|------|
| `dividends`（新） | string \| null | 全部股息。从来没有时 `null`（不显示这一行） |
| `interest`（新） | string \| null | 全部利息，同上 |
| `beforeFees` | object \| null | 扣除费用前。`realizedPnl`、`unrealizedPnl` = 期权 + 股票；`pnl` = 这两个数之和 + 股息 + 利息。**从来没有费用时仍为 `null`**，即使有股息 |
| `total` | object | 前两列同上；`pnl` = 期权 `pnl` + 股票 `pnl` + 股息 + 利息 + `accountFees` |

| 有股息 / 利息 | 有费用 | `beforeFees` | `total.pnl` |
|:--:|:--:|------|------|
| 否 | 否 | `null` | 期权 + 股票（与升级前相同） |
| 否 | 是 | 期权 + 股票 | 减去费用（与升级前相同） |
| 是 | 否 | `null` | 期权 + 股票 + 股息 + 利息 |
| 是 | 是 | `pnl` 含股息、利息 | `beforeFees.pnl` + `accountFees` |

FEAT-069 中"前三行 `pnl` = `realizedPnl` + `unrealizedPnl`"现在只对 `option`、`stock` 成立。

### 示例：验收 3
`GET /api/pnl-summary?range=ALL`，测试甲（完整响应）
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
    "asOfDate": "2026-12-29",
    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "total": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "excludedLabel": null,
    "quotesLastSuccessAt": "2026-12-29T15:05:00Z",
    "quotesLastSuccessAtLocal": "2026-12-29T10:05:00"
  },
  "realizedPlusUnrealized": { "option": "68.70", "stock": "100.00", "total": "168.70" },
  "dividends": "45.00",
  "interest": "3.20",
  "accountFees": "-25.00",
  "realizedPlusUnrealizedAfterFees": "191.90",
  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-29" },
  "allTime": {
    "option": { "realizedPnl": "68.70", "unrealizedPnl": "0.00", "pnl": "68.70" },
    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
    "dividends": "45.00",
    "interest": "3.20",
    "beforeFees": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "216.90" },
    "accountFees": "-25.00",
    "total": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "191.90" }
  },
  "monthSeries": [
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "symbolRanking": [
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ]
}
```

**验收 5**：`?range=CUSTOM&startDate=2026-12-21&endDate=2026-12-28`：顶层 `dividends` `"45.00"`、`interest` `"3.20"`、`accountFees` `"-25.00"`、`realizedPlusUnrealized` 和 `realizedPlusUnrealizedAfterFees` `null`，`allTime` 与上例相同。同一范围 `account-value-history` 的 `breakdown.dividends` 为 `null`。

**验收 7**：`?range=ALL`，`X-Account-Id: ALL`（各账户之和，不分列）
```json
{
  "dividends": "45.00",
  "interest": "5.00",
  "accountFees": "-25.00",
  "allTime": {
    "option": { "realizedPnl": "68.70", "unrealizedPnl": "0.00", "pnl": "68.70" },
    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
    "dividends": "45.00",
    "interest": "5.00",
    "beforeFees": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "218.70" },
    "accountFees": "-25.00",
    "total": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "193.70" }
  }
}
```
（只列本需求关心的字段。）

---

## `GET /api/dashboard`

| 字段 | 类型 | 说明 |
|------|------|------|
| `dividends` | object \| null | 从来没有股息时 `null`（不显示这一行） |
| `dividends.total` | string | 全部股息之和 |
| `dividends.currentMonth` | string | `currentMonth` 这个美东月内的股息之和。本月没有、以前有时 `"0.00"` |
| `interest` | object \| null | 利息，结构相同 |

`realizedPnl`、`currentMonthRealizedPnl` 不变。`ALL` 为各账户之和。

### 示例：验收 7
```json
{
  "asOfDate": "2026-12-29",
  "currentMonth": "2026-12",
  "cash": { "totalCash": "5091.90", "frozenCash": "0.00", "availableCash": "5091.90" },
  "realizedPnl": { "closedCount": 1, "total": "68.70" },
  "currentMonthRealizedPnl": { "closedCount": 1, "total": "68.70" },
  "positions": { "positionCount": 0, "frozenTotal": "0.00", "expiringWithin7DaysCount": 0, "expiredUnprocessedCount": 0 },
  "stockPositions": { "positionCount": 1 },
  "dividends": { "total": "45.00", "currentMonth": "45.00" },
  "interest": { "total": "3.20", "currentMonth": "3.20" },
  "accountFees": { "total": "-25.00", "currentMonth": "-25.00" }
}
```

---

## 验收数字核对

| 验收 | 核对 |
|------|------|
| 1 | 现金 10,000.00 − 5,000.00 + 149.35 = 5,149.35；+45.00 = 5,194.35；+3.20 − 25.00 − 80.65 = 5,091.90。总值 10,009.35 / 10,024.35 / 10,191.90，减净投入 10,000.00 |
| 2 | 5,091.90 + 6.00 = 5,097.90；累计 191.90 + 6.00 = 197.90 |
| 3 | 68.70 + 100.00 + 45.00 + 3.20 = 216.90；− 25.00 = 191.90 |
| 4 | 100.00 + 59.35 + 45.00 + 3.20 − 25.00 = 182.55 = 191.90 − 9.35 |
| 5 | 股票 150.00 + 期权 39.35（68.70 − 29.35）+ 3.20 − 25.00 = 167.55 = 191.90 − 24.35。X 移到 12-22：再加 45.00 = 212.55 = 191.90 + 20.65 |
| 7 | 10,191.90 + 2,001.80 = 12,193.70；− 12,000.00 = 193.70 = 168.70 + 45.00 + 5.00 − 25.00 |
| 8 | 改为 40.00：191.90 − 5.00 = 186.90。改回入金：10,191.90 − 10,045.00 = 146.90。删除：现金 5,046.90，总值 10,146.90，累计 146.90 |
| 9 | 1,000.00 + 50.00 − 1,030.00 = 20.00；删除后 −30.00，改为 29.99 后 −0.01，改为 30.00 后 0.00 |

---

## 数据库迁移

`V28__dividends_interest.sql`：
```sql
ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type;
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type
    CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE', 'DIVIDEND', 'INTEREST'));
ALTER TABLE cash_transfer ADD COLUMN symbol VARCHAR(10);
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_symbol
    CHECK (symbol IS NULL OR type = 'DIVIDEND');
```
- **H2 和 PostgreSQL 写法相同**，都是标准语法，一个文件即可。每条语句只做一件事：H2 不支持在一条 `ALTER TABLE` 里写多个动作。
- **不改任何数据**：类型约束只是放宽；新列可空、没有默认值，已有行都是 `NULL`，一定满足第二个约束。没有 `UPDATE`。
- `cash_ledger_entry` 不改：`source_type` 是 VARCHAR(40)，没有 CHECK；标的不存在流水里。
- 第二个约束是最后一道防线：代码漏清标的时写入失败，不会留下带标的的入金。
- 迁移前照常自动备份（Q60）。
- **失败夹具**顺延：`db/failing-migration/V28__simulated_failure.sql` 改名为 `V29__simulated_failure.sql`，并改文件里的注释。
- **不能只换回旧程序**：旧程序读到 `DIVIDEND` / `INTEREST` 会出错。要退回，须恢复 V28 之前的备份，或先把这些记录改回入金。

**撤销 V28**（只用于迁移测试；库里不能有股息、利息记录）。与 V27 不同，不能只删历史行，否则重跑时"列已存在"。先删约束再删列：
```sql
ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_symbol;
ALTER TABLE cash_transfer DROP COLUMN symbol;
ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type;
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE'));
DELETE FROM "flyway_schema_history" WHERE version = '28';
```

---

## 所有按资金类型判断的地方

### 后端（`com/optionmgr/`）

| 位置 | 现在 | 处理 |
|------|------|------|
| `cash/domain/TransferType` 枚举 | 三种 | **改**：加两种 |
| `cash/domain/TransferType.signedAmount` | 只有 `DEPOSIT` 为正 | **改**，用穷尽的 `switch`。**漏改时股息会减少现金** |
| `cash/domain/CashSourceType` | 三种资金来源 | **改**：加两种 |
| `cash/service/CashTransferService.create` | `!= DEPOSIT` 时检查现金 | **改**为按符号判断：金额为负时才检查 |
| `cash/service/CashTransferEditService.TRANSFER_SOURCES` | 三种 | **改**：由 `TransferType` 全部取值得出。**漏改时股息不能修改或删除（500）** |
| `cash/service/CashTransferEditService.typeLabel` | 穷尽的 `switch` | **改**：不加会编译失败 |
| 同上 `update`（没有修改的判断、保存）、`snapshot`、`summary`、`changes` | 没有标的 | **改**：加标的 |
| `cash/service/CashLedgerService.isTransfer` | 三种 | **改**：同一个集合，否则"历史"和标的不出现 |
| `cash/service/CashLedgerService.withTransferFlags`、`LedgerLine`、`cash/web/CashDtos`、`CashController` | 只补 `hasAuditLog` | **改**：同时补标的；加 `occurredAtLocal` |
| `cash/repository/CashTransferEntity` | 没有标的 | **改**：加列 |
| `cash/service/AccountFeeService`、`cash/domain/AccountFee(s)` | 只查 `FEE`，结果取负 | **改**：一次查三种（见「后端实现要点」） |
| `performance/service/AccountValueHistoryService.load` | 净投入只认 `DEPOSIT`、`WITHDRAWAL` | **不改**：是白名单，新类型自动不计入。只改注释，加股息、利息的来源 |
| `cash/repository/CashLedgerEntryRepository.earliestOccurredAt`（第一条记录） | 不分类型 | **不改** |
| `cash/domain/CashReplay`、`CashLedgerService.checkInsertion` / `replayWithChanges` / `currentBalance`（现金重放） | 只用带符号的金额 | **不改** |
| `audit/domain/AuditObjectType` | 只有注释写"deposit or withdrawal" | 只改注释 |
| 股票、期权的 `ledgerSource`、`STOCK_SOURCE_TYPES`、`TRADE_SOURCE_TYPES`，以及其余 `CashSourceType` 引用 | 只涉及交易来源 | **不改** |
| 迁移 SQL（V2、V6、V18、V27） | 历史文件 | **不改** |

主代码里没有按资金类型筛选的手写 SQL；净投入在 Java 里判断。

### 前端（`frontend/src/`）

| 位置 | 处理 |
|------|------|
| `api/types.ts` `CashTransferType`、`CashSourceType`（引用前者）、请求 / 响应 / 流水、`PnlSummary`、`PnlAllTime`、`Dashboard`、拆分 | **改**：两种类型和新字段 |
| `components/cash/transferTypes.ts` `TRANSFER_TYPE_LABELS`、`TRANSFER_TYPES`、提示、`LEDGER_FEE_HINT` | **改**：标签是 `Record`，漏加会编译失败；`TRANSFER_TYPES` 是数组，**漏加不会报错**，但选项、流水的"修改"和标签都会缺 |
| `components/cash/TransferTypeField.tsx` | **改**：提示现在只判断 `FEE`；加股息、利息的提示 |
| `components/cash/CashTransferForm.tsx` | **改**：卡片标题、标的字段、`FIELD_NAMES`（否则标的的错误不在字段下）、`toRequest`、初始值 |
| `components/cash/EditTransferModal.tsx` | **改**：标的字段并从流水的 `symbol` 预填、`FIELD_NAMES`、请求体。**漏预填会在保存时清掉标的** |
| `components/cash/CashLedgerTable.tsx` `SOURCE_TYPE_LABELS`、`isTransfer` | 自动跟随 `transferTypes.ts` |
| 同上，类型列、`transferSummary`（删除确认） | **改**：有标的时显示"股息 ZEXA" |
| `components/audit/AuditTable.tsx` `CASH_TRANSFER` 快照字段 | **改**：加标的 |
| 同上 `transferType` 格式、`objectLabel` | 自动跟随；有标的时的显示由前端加 |
| `components/analysis/PnlComposition.tsx`、`OverviewTab.tsx`、`performance/RangePnlBreakdown.tsx`、`pages/HomePage.tsx` | **改**：新行 |
| `components/analysis/analysisLabels.ts` `REALIZED_NOTE`、`components/performance/performanceLabels.ts` | **改**：文案 |
| `components/trade/tradeFormSupport.ts` `refreshAfterChange` | **不改**：已刷新所有相关查询 |

### 其它
- MCP：不读流水、不录资金记录，`get_period_pnl` 只取白名单字段，本需求中不受影响。
- 升级时仍开着的旧页面：流水显示 `DIVIDEND`，没有"修改"；总览的合计已含股息但没有股息行。刷新页面即可。

---

## 建议的 `data-testid`（前端和 qa 并行用）

| 位置 | testid |
|------|------|
| 资金页 | `cash-transfer-type-dividend`、`-interest`；`transfer-edit-type-dividend`、`-interest`；标的 `cash-transfer-symbol`、`transfer-edit-symbol`；提示 `cash-transfer-dividend-hint`、`-interest-hint`（修改窗口前缀 `transfer-edit`） |
| 组成表 | `pnl-composition-row-dividends`、`pnl-composition-row-interest` |
| 所选范围内 | 整行 `pnl-dividends-line`、`pnl-interest-line`；金额 `pnl-dividends`、`pnl-interest` |
| 区间拆分 | `perf-breakdown-source-row-dividends`、`perf-breakdown-source-row-interest` |
| 首页 | 整行 `dashboard-dividends`、`dashboard-interest`；金额加后缀 `-total`、`-month` |

---

## 会受影响的旧测试

| 测试 | 原因 | 谁 |
|------|------|----|
| `account/MigrationV24PremiumNotInStockCostTest` | 加 `UNDO_V28`（上面五条，最先执行）；重跑数 4 → 5 | backend |
| `account/MigrationV27AccountFeeTest` | 现在启动应用会一直迁到 V28：`cash_transfer` 多一列，`INTEREST` 变为合法。改为用 Flyway 只迁到 27 | backend |
| `account/MigrationV18CloseLotsTest` | 把当前库的行拷进 V16 库：`cash_transfer` 要去掉 `symbol` 列 | backend |
| `account/MigrationFromM1Test` | 拷贝旧库时去掉 `cash_transfer.symbol`；`db/failing-migration` 夹具 V28 → V29 | backend |
| `cash/web/CashControllerTest`（第 305 行）、`performance/web/AccountFeeControllerTest`（第 498 行） | 用 `INTEREST` 当非法类型，要换一个，如 `BONUS` | backend |
| `performance/web/AccountFeeControllerTest`、`AccountValueHistoryControllerTest`、`period/web/PnlAnalysisControllerTest` | `breakdown`、`pnl-summary`、`dashboard`、`allTime` 的完整 JSON 加字段 | backend |
| `cash/domain/AccountFeesTest`、`performance/domain/PerformanceDomainTest`、`RangeBreakdownTest`、`valuation/domain/AllTimePnlTest` | 构造参数和等式 | backend |
| `systemtest/Feat024…`、`Feat051…`、`Feat054…`、`Feat061…`、`Feat067…MigrationSystemTest` | 最新版本 27 → 28；撤销 V27 前先撤销 V28（建议新建 `V28DividendsInterestUndo`）；067 另有整行比较和拒绝 `INTEREST` 的断言 | qa |
| `systemtest/Feat067AccountFeesBoundarySystemTest`（第 317 行） | 用 `INTEREST` 当非法类型 | qa |
| `systemtest/Feat067AccountFeesSystemTest`（流水行、`pnl-summary` 等完整 JSON）、`Feat067…SystemTestBase`（`List.of("DEPOSIT", "WITHDRAWAL", "FEE")`、合计等式） | 新字段；要用于有股息的账户时等式也要加 | qa |
| `systemtest/Feat069…SystemTest`、`…SystemTestBase`（字段列表、`allTime` 等式） | 新字段 | qa |
| `systemtest/Feat063UnrealizedOnPnlSystemTest`、`Feat035AllAccountsSystemTestBase`（也影响 `Feat046…AcceptanceSystemTest`） | `pnl-summary` 完整 JSON、顶层字段列表、要去掉的字段 | qa |
| `systemtest/Feat064ValueHistorySystemTest` | `breakdown` 完整 JSON | qa |
| `systemtest/Feat066RangePnlBreakdownSystemTestBase` | `BREAKDOWN_FIELDS`；各行之和 | qa |
| 前端 `test/pnlFixtures.ts`、`PerformanceBreakdown.test`、`AccountFees.test`、`Performance.test`、`PnlAnalysisPage.test` | 夹具加字段；卡片标题、图下说明、已实现说明 | frontend |
| `e2e/support/fixtures.ts` | 类型、标签、`chooseType` 只有三种 | qa |
| e2e `feat-008`、`feat-040`、`feat-069` | 已实现页说明 | qa |
| e2e `feat-064`、`feat-066`、`feat-067` | 图下说明、区间盈亏问号说明；067 另有卡片标题、流水上方说明 | qa |

---

## 后端实现要点

- 把 `AccountFee` / `AccountFees` / `AccountFeeService` 扩成一个来源：一次从 `cash_transfer` 读出 `FEE`、`DIVIDEND`、`INTEREST`（含标的），按类型和日期求和，符号取自 `TransferType`。没有该类型的记录为 `null`。总览、拆分、首页共用，FEAT-070 按标的也用它。不要改成从流水读，否则拆分的核对失去意义。
- `PnlParts` 加累计股息、累计利息；`RangeBreakdown`、`AllTimePnl`、`RealizedPlusUnrealized.totalAfterFees` 按上面的等式。纯函数，不再取整。
- 股息、利息不进 `PnlSummary`，所以已实现、统计、按标的、按月不会受影响。
- `PUT` 区分缺省与 `null`：请求字段用 `JsonNode`（缺省 = Java `null`，JSON `null` = `NullNode`），与 `AdjustedContractController.DeliverableCashRequest` 相同；跨字段校验用类级约束，与其它字段的错误一起返回。
- 测试：每条验收至少一个；另测五种类型互改、入金以外的正数类型符号、标的缺省 / `null` / 空白、旧审计快照（没有 `symbol` 键）照常返回、期初日 / 期末日 / 周末 / 缺口、资金记录与流水不一致时出现未归类差额、有股息没有费用时的 `allTime`、V28 前后数据不变。
