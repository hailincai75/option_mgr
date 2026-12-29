# FEAT-069 盈亏分析页：统一时间范围、全部时间盈亏组成、按月 / 按标的补充数据

> **FEAT-070 修订**：新增 `symbolTable`，已实现 tab 的按标的表改用它；`symbolRanking` 不变，仍用于图。见 [FEAT-070.md](FEAT-070.md)。

> **FEAT-068 修订**：顶层和 `allTime` 新增 `dividends`、`interest`；`allTime.beforeFees.pnl`、`allTime.total.pnl` 包含它们，`beforeFees` 仍只在有费用时有值。见 [FEAT-068.md](FEAT-068.md)。

需求：`docs/requirements/FEAT-069-pnl-analysis-page.md`；Q364–Q367 全部选 A。标的和账户名均为虚构，数字与需求场景 G 一致（今天 2026-12-29，10:05 行情成功）。

**兼容性一览**：没有新端点、新错误码、迁移；测试支持不变。

| 接口 | 新增 | 变化 |
|------|------|------|
| `GET /api/pnl-summary`（[FEAT-008](FEAT-008.md)、[040](FEAT-040.md)、[063](FEAT-063.md)、[067](FEAT-067.md)） | 参数 `range`；字段 `period`、`allTime`、`monthSeries`、`symbolRanking` | 不带 `range` 的请求，已有字段和错误都不变 |
| `GET /api/account-value-history`（[FEAT-064](FEAT-064.md)、[066](FEAT-066.md)） | `range` 新取值 `LAST_12_MONTHS`；自定义可只填一端；字段 `period` | 两处错误文案，见「错误」 |
| `GET /api/statistics`（[FEAT-031](FEAT-031.md)） | `range` 新取值 `LAST_1_MONTH`、`LAST_3_MONTHS`；自定义可只填一端；字段 `period` | 同上 |
| `GET /api/statistics/expiration-weeks` | — | 不变，仍只支持单账户（Q366 A） |
| MCP | — | 只改说明文字，见「MCP」 |

**每个 tab 请求什么**

| tab | 请求 | 单账户 | `X-Account-Id: ALL` |
|------|------|:--:|:--:|
| 总览：累计盈亏卡片、组成表、范围内费用 | `pnl-summary` | ✓ | ✓ |
| 总览：总值、净投入、区间盈亏、拆分、曲线、每日数据 | `account-value-history` | ✓ | ✓ |
| 已实现 | `pnl-summary`（与总览同一请求，可共用缓存） | ✓ | ✓ |
| 交易分析 | `statistics` | ✓ | 400 `ALL_ACCOUNTS_NOT_SUPPORTED`，前端不发请求 |
| 持仓页到期周 | `statistics/expiration-weeks` | ✓ | 同上 |

扩展现有接口就够：总览的两个请求正好是"行情"和"收盘"两部分，各自失败、各自重试；累计盈亏、组成表和范围内费用出自同一次读取。

---

## 统一的时间范围

### 参数（三个接口相同）

| 参数 | 规则 |
|------|------|
| `range` | `LAST_1_MONTH`、`LAST_3_MONTHS`、`THIS_YEAR`、`LAST_12_MONTHS`、`ALL`、`CUSTOM`，大写，精确匹配 |
| `startDate` / `endDate` | 美东日期 `YYYY-MM-DD`，两端包含。只用于 `CUSTOM`，**至少填一个** |

不带 `range`（或空白）时各接口保持原来的行为：

| 接口 | 不带 `range` |
|------|------|
| `pnl-summary` | 原来的用法：日期可填 0、1、2 个，都不填 = 全部时间 |
| `account-value-history` | 等于 `ALL`；不能带日期 |
| `statistics` | 等于 `LAST_12_MONTHS`；不能带日期 |

所以新页面**每次都要明确传 `range`**（页面默认是 `ALL`，与 `statistics` 的接口默认值不同）。

### `period`：实际起止日期

三个响应都新增顶层对象 `period`，永不为 `null`。账户、`range`、日期相同时，三个接口的 `period` 逐字相同，由同一段代码算出。

| 字段 | 类型 | 说明 |
|------|------|------|
| `asOfDate` | string | 今天（美东） |
| `range` | string | 实际使用的范围。`pnl-summary` 不带 `range` 时：没有日期为 `ALL`，有任一日期为 `CUSTOM` |
| `startDate` | string \| null | 实际起始日 |
| `endDate` | string | 实际结束日 |

| `range` | `startDate` | `endDate` | 场景 G |
|---------|----|----|------|
| `LAST_1_MONTH` / `LAST_3_MONTHS` | 今天减 1 / 3 个月的同一日，没有这一日时取月末 | 今天 | 2026-11-29 / 2026-09-29 ~ 2026-12-29 |
| `THIS_YEAR` | 今年 1 月 1 日 | 今天 | 2026-01-01 ~ 2026-12-29 |
| `LAST_12_MONTHS` | 本月往前 11 个月的 1 日 | 今天 | 2026-01-01 ~ 2026-12-29 |
| `ALL` | 第一条记录的日期 | 今天 | 2026-10-05 ~ 2026-12-29 |
| `CUSTOM` 两端都填 | 原样 | 原样 | |
| `CUSTOM` 只填开始 | 原样 | 今天 | 填 12-01：2026-12-01 ~ 2026-12-29 |
| `CUSTOM` 只填结束 | 第一条记录的日期 | 原样 | |

- **第一条记录**：资金、股票、期权任一种，按美东日期（同 FEAT-064）；`X-Account-Id: ALL` 取各账户中最早的。
- **没有记录**：`ALL` 和只填结束时 `startDate` 为 `null`。只填结束、且结束日早于第一条记录时也是 `null`。
- **日期在今天之后**：不是错误。填了的日期原样返回；范围内没有的日子没有数据。只填开始、且开始日晚于今天时，`endDate` = `startDate`，结果为空。
- 预设范围的起始日可以早于第一条记录，不会改成第一条记录的日期。
- 不变量：`startDate` 不为 `null` 时，`startDate` ≤ `endDate`。

### 与原有 `startDate` / `endDate` 字段的关系

原有字段保留，含义不变。**页头显示范围和"截至日期"一律用 `period`。**

| 接口 | 原有 `startDate` / `endDate` |
|------|------|
| `pnl-summary` | 实际用来筛选的日期，某一端不限时为 `null`。不带 `range` 时照旧原样回显；`ALL` 两个都是 `null`；只填一端时另一端是 `null`；预设范围两个都有值。跳转已平仓页的链接用它（见「前端注意」） |
| `account-value-history` | 与 `period` 相同 |
| `statistics` | 与 `period` 相同，**唯一例外**是 `ALL`：照旧为第一条相关记录所在月的 1 日（场景 G 为 `2026-10-01`，而 `period.startDate` 是 `2026-10-05`） |

### 错误

全部沿用现有错误码；先报全部 `BAD_REQUEST`，没有时再报 `VALIDATION_ERROR`；账户请求头的错误仍先于参数检查。

| 情况 | HTTP / code | `details` |
|------|------|------|
| `range` 不是上面的值 | 400 `BAD_REQUEST` | `range`：`范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM`（**文案变化**：三个接口统一） |
| 日期格式不对或日期不存在 | 400 `BAD_REQUEST` | 该字段：`日期格式不正确（YYYY-MM-DD）` |
| `CUSTOM` 两个日期都没填 | 400 `VALIDATION_ERROR` | 只有一项，`startDate`：`自定义范围至少要填开始日期或结束日期`（**文案变化**：原来两个字段各一项，现在只填一个就够，原文案不再正确） |
| 开始晚于结束 | 400 `VALIDATION_ERROR` | `endDate`：`开始日期不能晚于结束日期` |
| 带了日期但 `range` 不是 `CUSTOM` | 400 `VALIDATION_ERROR` | `range`：`只有自定义范围可以指定开始 / 结束日期`。`pnl-summary` 不带 `range` 时不检查这一条 |

**原来的请求，现在的结果**

| 请求 | 原来 | 现在 |
|------|------|------|
| `statistics`、`account-value-history`：`CUSTOM` 只填一端 | 400 `VALIDATION_ERROR` | **200** |
| `statistics?range=LAST_1_MONTH` / `LAST_3_MONTHS` | 400 `BAD_REQUEST` | **200** |
| `account-value-history?range=LAST_12_MONTHS` | 400 `BAD_REQUEST` | **200** |
| `CUSTOM` 两端都不填 | 400 `VALIDATION_ERROR` | 不变，文案见上 |
| `statistics`、`account-value-history`：不带 `range` 却带日期；预设范围带日期 | 400 `VALIDATION_ERROR` | 不变 |
| 小写或未知的 `range` | 400 `BAD_REQUEST` | 不变，文案见上 |
| `pnl-summary` 只带日期、只带一个日期、都不带 | 200 | 不变 |
| `pnl-summary` 带 `range` | 参数被忽略 | 按上面的规则；非法值报错 |

例：`GET /api/pnl-summary?range=CUSTOM&startDate=2026-12-28&endDate=2026-12-10`
```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "status": 400,
  "path": "/api/pnl-summary",
  "timestamp": "2026-12-29T15:05:00Z",
  "details": [ { "field": "endDate", "message": "开始日期不能晚于结束日期" } ]
}
```

---

## `GET /api/pnl-summary?range=&startDate=&endDate=`

原有字段都不变，包括 `bySymbol`（标的字母序）、`byMonth`（倒序，只有有记录的月份）、`realizedPlusUnrealized` 和 `realizedPlusUnrealizedAfterFees`（两个日期都没有筛选时才有值；`range=ALL` 也算）。`accountFees` 仍是**所选范围内**的费用，`unrealized` 仍不受范围影响。

新增字段在带或不带 `range` 时都返回。

### `allTime`：累计盈亏和组成（总览）

**任何范围下都是全部时间的值**，永不为 `null`。

| 字段 | 类型 | 组成表的行 |
|------|------|------|
| `option` | object | 期权 |
| `stock` | object | 股票 |
| `beforeFees` | object \| null | 扣除费用前 = 期权 + 股票。从来没有费用时 `null`（不显示这一行） |
| `accountFees` | string \| null | 费用（负数），只有合计列。从来没有费用时 `null`（不显示这一行） |
| `total` | object | 合计。**累计盈亏卡片 = `total.pnl`** |

`option` / `stock` / `beforeFees` / `total` 结构相同：`realizedPnl`、`unrealizedPnl`、`pnl`，都是 scale 2 的字符串。

- 前三行 `pnl` = `realizedPnl` + `unrealizedPnl`。
- `total.realizedPnl`、`total.unrealizedPnl` = 期权 + 股票；`total.pnl` = 这两个数之和 + `accountFees`（`null` 按 0）。所以有费用时，合计行的前两列加起来不等于第三列，差的就是费用。
- 与 `range=ALL` 的原有字段相同：`option.pnl` / `stock.pnl` = `realizedPlusUnrealized.option` / `stock`；`total.pnl` = `realizedPlusUnrealizedAfterFees`，没有费用时 = `realizedPlusUnrealized.total`。
- 行情时间是 `unrealized.quotesLastSuccessAtLocal`（从未成功为 `null`，显示 `—`）；未计入提示是 `unrealized.excludedLabel`。未计入的持仓不在 `allTime` 里。
- `X-Account-Id: ALL`：各账户之和，不分列。

**所选范围内的费用**：`accountFees`。范围不是 `ALL` 且它不为 `null` 时显示那一行（验收 5）。两个 `accountFees` 不要混用：顶层的随范围变，`allTime.accountFees` 不变。

### `monthSeries[]`：每个月，含空月份（已实现，按月图）

- 每项结构与 `byMonth[]` 相同：`month`、`closedCount`、`realizedPnl`、`option`、`stock`。空月份是 0 笔、`"0.00"`。没有累计。
- **升序**，最早的月在前。表仍用 `byMonth`（倒序，没有空月份）。
- 有记录的月份与 `byMonth` 中该月逐字相同；各月之和 = `realizedPnlTotal`。
- 首尾两个月只含范围内的记录。
- 单账户和 `ALL` 都有。单账户时月份与 `statistics.monthlyRealized.months` 同范围相同。

从哪个月到哪个月：

| 范围 | 起始月 | 结束月 |
|------|------|------|
| 有起始日（预设、只填开始、两端都填） | 起始日所在月 | `period.endDate` 所在月，可以在今天之后 |
| 没有起始日（`ALL`、只填结束） | 范围内第一条**相关记录**所在月，同 FEAT-031 | 同上 |

相关记录 = 已平仓页的记录和 BTO / STO / BTC / STC 期权交易；`X-Account-Id: ALL` 取各账户中最早的。入金、买入股票不算，所以一月入金、十月第一次交易时，图从十月开始，不会多出九个空月，与现在的统计图相同。没有相关记录时为 `[]`。

`monthSeries` 不为空不代表有记录，空状态看 `closedCount`。

### `symbolRanking[]`：按盈亏排序的标的（已实现，图和表，Q365）

- 与 `bySymbol[]` 相同的行（`symbol`、`closedCount`、`realizedPnl`、`option`、`stock`），只是顺序不同。
- **`realizedPnl` 从高到低；相同时按 `symbol` 字符编码升序**。按合计排，不看期权 / 股票的拆分。与 `statistics.bySymbol` 的次序规则相同。
- 图和表都按数组顺序显示，前端不排序。没有记录时 `[]`。

### 示例

**验收 1、2**：`GET /api/pnl-summary?range=ALL`，测试甲（完整响应）
```json
{
  "startDate": null,
  "endDate": null,
  "closedCount": 2,
  "realizedPnlTotal": "18.40",
  "option": { "closedCount": 2, "realizedPnl": "18.40" },
  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
  "bySymbol": [
    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "byMonth": [
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "month": "2026-10", "closedCount": 1, "realizedPnl": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "unrealized": {
    "asOfDate": "2026-12-29",
    "option": { "marketValue": "-160.00", "unrealizedPnl": "-10.65", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "total": { "marketValue": "4940.00", "unrealizedPnl": "89.35", "includedCount": 2, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "excludedLabel": null,
    "quotesLastSuccessAt": "2026-12-29T15:05:00Z",
    "quotesLastSuccessAtLocal": "2026-12-29T10:05:00"
  },
  "realizedPlusUnrealized": { "option": "7.75", "stock": "100.00", "total": "107.75" },
  "accountFees": "-25.00",
  "realizedPlusUnrealizedAfterFees": "82.75",
  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-10-05", "endDate": "2026-12-29" },
  "allTime": {
    "option": { "realizedPnl": "18.40", "unrealizedPnl": "-10.65", "pnl": "7.75" },
    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
    "beforeFees": { "realizedPnl": "18.40", "unrealizedPnl": "89.35", "pnl": "107.75" },
    "accountFees": "-25.00",
    "total": { "realizedPnl": "18.40", "unrealizedPnl": "89.35", "pnl": "82.75" }
  },
  "monthSeries": [
    { "month": "2026-10", "closedCount": 1, "realizedPnl": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "month": "2026-11", "closedCount": 0, "realizedPnl": "0.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "symbolRanking": [
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ]
}
```

**验收 4**：`?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28`（`unrealized` 和 `allTime` 与上例逐字相同，省略）
```json
{
  "startDate": "2026-12-10",
  "endDate": "2026-12-28",
  "closedCount": 1,
  "realizedPnlTotal": "-80.30",
  "option": { "closedCount": 1, "realizedPnl": "-80.30" },
  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
  "bySymbol": [
    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "byMonth": [
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "realizedPlusUnrealized": null,
  "accountFees": "-25.00",
  "realizedPlusUnrealizedAfterFees": null,
  "period": { "asOfDate": "2026-12-29", "range": "CUSTOM", "startDate": "2026-12-10", "endDate": "2026-12-28" },
  "monthSeries": [
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "symbolRanking": [
    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ]
}
```

**验收 5**：`?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-28`：`closedCount` 0，`accountFees` `"-25.00"`，`monthSeries` 只有 2026-12（0 笔），`symbolRanking` `[]`，`allTime` 不变。

**验收 6**

| 请求 | `startDate` / `endDate` | `period` 起 ~ 止 | 其它 |
|------|------|------|------|
| `?range=LAST_12_MONTHS` | `2026-01-01` / `2026-12-29` | 2026-01-01 ~ 2026-12-29 | 2 笔、`"18.40"`；`monthSeries` 12 项 2026-01 … 2026-12，2026-01 ~ 2026-09 和 2026-11 为 0 笔、`"0.00"` |
| `?range=CUSTOM&startDate=2026-12-01` | `2026-12-01` / `null` | 2026-12-01 ~ 2026-12-29 | 1 笔、`"-80.30"`；`monthSeries` 只有 2026-12 |
| `?startDate=2026-12-01`（旧用法） | `2026-12-01` / `null` | 同上，`range` `CUSTOM` | 同上 |

**验收 8**：`?range=ALL`，`X-Account-Id: ALL`
```json
{
  "closedCount": 3,
  "realizedPnlTotal": "78.40",
  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-10-05", "endDate": "2026-12-29" },
  "allTime": {
    "option": { "realizedPnl": "78.40", "unrealizedPnl": "-10.65", "pnl": "67.75" },
    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
    "beforeFees": { "realizedPnl": "78.40", "unrealizedPnl": "89.35", "pnl": "167.75" },
    "accountFees": "-25.00",
    "total": { "realizedPnl": "78.40", "unrealizedPnl": "89.35", "pnl": "142.75" }
  },
  "monthSeries": [
    { "month": "2026-10", "closedCount": 1, "realizedPnl": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "month": "2026-11", "closedCount": 0, "realizedPnl": "0.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "month": "2026-12", "closedCount": 2, "realizedPnl": "-20.30",
      "option": { "closedCount": 2, "realizedPnl": "-20.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "symbolRanking": [
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "symbol": "QRTV", "closedCount": 2, "realizedPnl": "-20.30",
      "option": { "closedCount": 2, "realizedPnl": "-20.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ]
}
```
（只列本需求关心的字段，其余原有字段照常返回。）

**没有任何记录的账户**，`?range=ALL`，新增字段：
```json
{
  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": null, "endDate": "2026-12-29" },
  "allTime": {
    "option": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" },
    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" },
    "beforeFees": null,
    "accountFees": null,
    "total": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" }
  },
  "monthSeries": [],
  "symbolRanking": []
}
```

---

## `GET /api/account-value-history`

只有「统一的时间范围」里的变化；`summary`（含 `breakdown`）、`points`、`firstValuedDate` / `lastValuedDate` 的算法都不变。

- 只填一端：`points` 是 `period` 起止之间的点。只填结束且早于第一条记录时 `points` 为 `[]`，`summary` 同"没有总值"。
- 范围内没有总值时，页面的总值、净投入、区间盈亏显示 `—`；累计盈亏来自 `pnl-summary.allTime`，照常显示。
- `summary.latest.cumulativePnl`（按收盘）仍返回，新页面的卡片不用它。

**验收 4**：`?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28`（省略 `points`，12 个点，12-25 休市）
```json
{
  "asOfDate": "2026-12-29",
  "range": "CUSTOM",
  "startDate": "2026-12-10",
  "endDate": "2026-12-28",
  "period": { "asOfDate": "2026-12-29", "range": "CUSTOM", "startDate": "2026-12-10", "endDate": "2026-12-28" },
  "firstValuedDate": "2026-10-05",
  "lastValuedDate": "2026-12-28",
  "summary": {
    "valuedCount": 12,
    "estimatedCount": 0,
    "gapCount": 0,
    "latest": { "date": "2026-12-28", "status": "OK", "totalValue": "20042.75", "netInvested": "20000.00", "cumulativePnl": "42.75" },
    "rangePnl": "24.35",
    "rangePnlFromDate": "2026-12-10",
    "rangePnlToDate": "2026-12-28",
    "breakdown": {
      "from": { "date": "2026-12-10", "status": "OK", "totalValue": "20018.40", "netInvested": "20000.00", "cumulativePnl": "18.40" },
      "to": { "date": "2026-12-28", "status": "OK", "totalValue": "20042.75", "netInvested": "20000.00", "cumulativePnl": "42.75" },
      "change": { "totalValue": "24.35", "netInvested": "0.00", "cumulativePnl": "24.35" },
      "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "50.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "50.00", "pnl": "50.00" },
      "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "-0.65", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "-0.65", "pnl": "-0.65" },
      "total": { "realizedPnl": "0.00", "unrealizedPnlChange": "49.35", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "49.35", "pnl": "24.35" },
      "accountFees": "-25.00",
      "pendingFraction": null,
      "unclassified": null
    }
  }
}
```

| 验收 | 请求 | `summary` |
|------|------|------|
| 1 | `?range=ALL` | `latest` 同上；`rangePnl` `"42.75"`，2026-10-05 → 2026-12-28 |
| 5 | 自定义 12-15 ~ 12-28 | `rangePnl` `"49.35"`；`breakdown.from` 总值 `"19993.40"`、累计 `"-6.60"`；`breakdown.accountFees` `null` |
| 6 | `?range=LAST_12_MONTHS` | 同验收 1；`period` 2026-01-01 ~ 2026-12-29 |
| 8 | `?range=ALL`，`X-Account-Id: ALL` | `latest` 总值 `"23102.75"`、净投入 `"23000.00"`、累计 `"102.75"`；`rangePnl` `"102.75"` |

---

## `GET /api/statistics`

只有「统一的时间范围」里的变化。五个图的数据都照旧返回，新页面只用 `monthlyPremium`、`winLoss`、`endings`。月份轴（`monthlyRealized.months`、`monthlyPremium.months`）的起止规则与 `monthSeries` 相同；只填结束时按"没有起始日"处理。

**验收 3**：`?range=ALL`，测试甲（省略 `monthlyRealized`、`bySymbol`）
```json
{
  "range": "ALL",
  "startDate": "2026-10-01",
  "endDate": "2026-12-29",
  "asOfDate": "2026-12-29",
  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-10-05", "endDate": "2026-12-29" },
  "monthlyPremium": {
    "tradeCount": 5,
    "received": "419.05",
    "paid": "251.30",
    "net": "167.75",
    "months": [
      { "month": "2026-10", "tradeCount": 2, "received": "149.35", "paid": "50.65", "net": "98.70" },
      { "month": "2026-11", "tradeCount": 0, "received": "0.00", "paid": "0.00", "net": "0.00" },
      { "month": "2026-12", "tradeCount": 3, "received": "269.70", "paid": "200.65", "net": "69.05" }
    ]
  },
  "winLoss": {
    "includedCount": 2, "excludedCount": 0, "excluded": [],
    "winCount": 1, "lossCount": 1, "breakevenCount": 0,
    "winRatePercent": "50.0", "averageWin": "98.70", "averageLoss": "-80.30", "winLossRatio": "1.23",
    "largestWin": "98.70", "largestLoss": "-80.30",
    "histogram": {
      "binWidth": "20",
      "bins": [
        { "lower": "-100", "upper": "-80", "count": 1 },
        { "lower": "-80", "upper": "-60", "count": 0 },
        { "lower": "-60", "upper": "-40", "count": 0 },
        { "lower": "-40", "upper": "-20", "count": 0 },
        { "lower": "-20", "upper": "0", "count": 0 },
        { "lower": "0", "upper": "20", "count": 0 },
        { "lower": "20", "upper": "40", "count": 0 },
        { "lower": "40", "upper": "60", "count": 0 },
        { "lower": "60", "upper": "80", "count": 0 },
        { "lower": "80", "upper": "100", "count": 1 }
      ]
    }
  },
  "endings": {
    "totalContracts": 2,
    "totalCount": 2,
    "byType": [
      { "type": "CLOSE", "contracts": 2, "count": 2, "percent": "100.0" },
      { "type": "EXPIRE", "contracts": 0, "count": 0, "percent": "0.0" },
      { "type": "ASSIGN", "contracts": 0, "count": 0, "percent": "0.0" },
      { "type": "EXERCISE", "contracts": 0, "count": 0, "percent": "0.0" }
    ]
  }
}
```

**验收 9**（接口不变）：`GET /api/statistics/expiration-weeks`
```json
{
  "asOfDate": "2026-12-29",
  "positionCount": 1,
  "contracts": 1,
  "frozenTotal": "0.00",
  "expiredUnprocessed": null,
  "weeks": [
    { "weekStart": "2027-01-11", "weekEnd": "2027-01-17", "positionCount": 1, "contracts": 1, "frozen": "0.00" }
  ]
}
```

---

## MCP

工具、参数、数字都不变：`get_period_pnl` 总是带两个日期、不带 `range`，只取原有字段。只改说明文字：

| 位置 | 原句 | 改为 |
|------|------|------|
| `mcp/src/server.ts`，`get_period_pnl` 说明 | 不含账户费用，费用在网页的盈亏汇总和账户表现里看。 | 不含账户费用，费用在网页的盈亏分析页（总览）里看。 |
| `mcp/README.md`，`month` / `quarter` / `year` 一条 | 与网页盈亏汇总页选同一账户、同一日期范围时相同 | 与网页盈亏分析页的"已实现"选同一账户、同一日期范围时相同 |
| `mcp/README.md`，"读数字时注意" | 费用在网页的盈亏汇总和账户表现里看 | 费用在网页的盈亏分析页（总览）里看 |

`mcp/test/periodPnl.test.ts` 中断言第一句的一条同时改（backend-dev）。已连接的客户端要重新构建并重连后才看到新说明。

---

## 前端注意

- 总览和已实现用同一个 `pnl-summary` 请求和缓存键；切换 tab 不需要重新请求。
- 页头的截至日期和起止日期取当前 tab 响应的 `period`；`period.range` = `ALL` 时显示"全部时间"。`period.startDate` 为 `null` 时起始日显示 `—`。
- 跳转已平仓页的链接用 `pnl-summary` **响应里的顶层 `startDate` / `endDate`**，不用 `period`：
  - 标的：原样带上，`null` 的不带。
  - 月份：该月首日到末日，再按不为 `null` 的一端截短（现有 `monthRangeWithin`）。所以"全部"时点 2026-12 是 12-01 ~ 12-31（验收 2），近 12 个月时是 12-01 ~ 12-29。
- `beforeFees`、两个 `accountFees` 都按"不为 `null` 就显示"处理；顶层 `accountFees` 那一行另外要求范围不是 `ALL`。
- 旧网址跳转后都要带明确的 `range`：`/pnl-summary` 有任一日期 → `CUSTOM`；`/statistics` 不带 `range` → `ALL`，不要交给接口默认值。
- 自动刷新沿用现有规则：`pnl-summary` 在写操作和行情变化后重新查询。

## qa 注意

- 最有用的核对：同一账户、同一范围，三个接口的 `period` 相同；`monthSeries` = `monthlyRealized.months` 去掉累计；`symbolRanking` = `statistics.bySymbol`，也 = `bySymbol` 重新排序；任何范围的 `allTime` 都相同，且 = `range=ALL` 的原有合计字段；`range=ALL` 与不带参数的响应只在时间推移时才会不同（`period.range` 也都是 `ALL`）。
- 并列次序：造两个标的已实现相同（含一个只有股票、一个只有期权），应按代码升序。
- 边界：没有记录、只有入金的账户；只填结束且早于第一条记录；只填开始且晚于今天；结束日在未来（`monthSeries` 到那个月）。
- 场景 G 的已平仓、净值要对上，需要 10-06 起每个交易日都有 ZEXA 收盘价，持有期权的日子有该合约收盘价。

**会受影响的旧测试**

| 测试 | 原因 | 谁 |
|------|------|----|
| `statistics/web/StatisticsControllerTest`（`ac7_…`）、`statistics/domain/StatisticsDomainTest`、`performance/domain/PerformanceDomainTest` | 错误文案、只填一端现在合法；范围类合并 | backend |
| `performance/web/AccountFeeControllerTest` | `pnl-summary` 完整 JSON 多四个字段 | backend |
| `systemtest/Feat031StatisticsSystemTest`（`badRequests`、`validationErrors`） | 同第一行 | qa |
| `systemtest/Feat064ValueHistoryBoundarySystemTest`（`invalidParameters`）、`Feat064ValueHistorySystemTestBase.BODY_FIELDS` | `LAST_12_MONTHS` 和只填一端现在合法，文案；顶层多 `period` | qa |
| `systemtest/Feat063UnrealizedOnPnlSystemTest`、`Feat067AccountFeesSystemTest` | `pnl-summary` 完整 JSON 和字段列表多四个字段 | qa |

---

## 后端实现要点

- 一个共用的领域类（范围枚举 + 起止日期计算，不依赖 Spring）和一个共用的参数解析，替换 `StatisticsRange` / `PerformanceRange` 和两个 `…Query` 中重复的部分。`pnl-summary` 不带 `range` 时仍走原来的 `TradeListQuery` 解析，错误逐字不变。
- 第一条记录的日期用轻量查询（资金流水、股票、期权各取最早时间），不为它重放整个历史。测试断言它等于 `AccountHistory.firstRecordDate`。
- `allTime` 和范围内的已实现来自同一次读取的全部已平仓记录，范围在内存里按美东日期筛选；与现有的筛选等价。没有限制的一端不加筛选条件，保证 `ALL` 与不带日期的旧请求相同。
- 组成的加法、月份补齐和排序都放 domain；月份轴和 `statistics` 用同一个函数。
- 已知限制：自定义起始日很早时（如 1900 年），`monthSeries` 会很长，与现在的统计接口相同，不设上限。
