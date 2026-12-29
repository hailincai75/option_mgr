# FEAT-031 统计图表（第一批）

> **FEAT-069 修订**：`range` 新增 `LAST_1_MONTH`、`LAST_3_MONTHS`；`CUSTOM` 可只填一端；`range` 非法和 `CUSTOM` 两端都不填的错误文案改变；新增字段 `period`。以下与此冲突的描述以 FEAT-069 为准。见 [FEAT-069.md](FEAT-069.md)。

> **FEAT-061 起修订**：图 D `winLoss` 计入指派 / 行权的期权行（按其 `realizedPnl` 判胜负，Q330），`excludedCount` 恒为 0、`excluded` 恒为 `[]`；图 A / C 金额含指派 / 行权的期权盈亏。以下凡与此冲突的描述以 [FEAT-061.md](FEAT-061.md) 为准。

> **FEAT-062 修订**：图 B 不计 `SPLIT_OPEN`；图 C 按 `deliverableSymbol`；图 D / E 不含 `SPLIT_REMOVE`；`/expiration-weeks` 含调整后合约。见 [FEAT-062.md](FEAT-062.md)。

只读，不改数据库、不存统计结果；每次请求按现有记录现算（交易、平仓、到期处理、修改 / 删除后重新请求即得新值）。已定问题见需求文件与 `docs/decisions.md`（Q272–Q284）。

## 接口划分（为什么是两个接口）

| 接口 | 图 | 受时间范围影响 |
|------|----|----------------|
| `GET /api/statistics` | A 每月已实现、B 每月净权利金、C 按标的排行、D 胜负、E 结束方式 | 是 |
| `GET /api/statistics/expiration-weeks` | F 当前持仓按到期周 | 否（当前快照） |

理由：
- A、C、D、E 都来自**同一组已实现记录**（已平仓页同范围的全部行），B 与 A 共用同一月份轴和同一范围解析。放在一个响应里由后端一次重放算出，保证各图互相一致（A 总计 = C 各标的之和 = D 计入 + 未计入笔数 = 盈亏汇总同范围），且范围解析（今年 / 近 12 个月 / 全部 / 自定义）只做一次。
- F 与范围无关（规则 2），单独一个接口：切换范围时前端只重新请求 `/api/statistics`，F 不重新请求、数字不变（验收 6）；F 出错也不影响 A–E，反之亦然。
- 不按图拆成 6 个接口：A–E 是同一数据源，拆开只会多次重放、多份范围回显，且分次请求之间若有数据修改，各图可能来自不同快照而对不上。

**前端注意（"一个图出错不影响其它图"）**：A–E 共享一个请求，请求失败时 A–E 同时显示错误 + 重试（重试即重新请求这一个接口）；F 独立。单个图渲染出错（图表库异常等）请在每个图外各包一个错误边界，不影响其它图。

## 通用

- 两个接口都要求 `X-Account-Id: <账户 id>`（FEAT-033），只统计该账户。
- **全部账户（Q272 A）**：两个接口都**不接受** `X-Account-Id: ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`（FEAT-035 的读请求兜底，`message` `此接口暂不支持全部账户，请选择一个账户`）。前端在全部账户模式下不发请求，显示"统计需要选择一个账户" + 每个账户一个按钮（同 Q217）。接受 `ALL` 的 GET 仍是 13 个（FEAT-047），本需求不增加。
- 账户错误同 FEAT-033：没带 → 400 `ACCOUNT_REQUIRED`；不是整数 → 400 `BAD_REQUEST`；不存在 → 404 `ACCOUNT_NOT_FOUND`。
- **今天** `asOfDate` = 服务器当前时间的美东日期（测试支持的假时钟同样生效）。
- 金额一律字符串、scale 2、带符号（负数带 `-`，正数不带 `+`）；百分比为字符串、scale 1（如 `"75.0"`）；比值字符串 scale 2。舍入一律 `HALF_UP`。
- 前端只画图和显示，所有合计、累计、占比、分组都用后端给的值，不相加、不换算（规则 10）。

---

## `GET /api/statistics?range=&startDate=&endDate=`

### 参数

| query 参数 | 规则 |
|------------|------|
| `range` | 可选，`THIS_YEAR` / `LAST_12_MONTHS` / `ALL` / `CUSTOM`（大写，精确匹配）。不传或空白 = `LAST_12_MONTHS`（Q273 默认）。其它值 → 400 `BAD_REQUEST`，field `range`，`范围只能是 THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM` |
| `startDate` / `endDate` | 美东日期 `YYYY-MM-DD`，两端包含。**只在 `range=CUSTOM` 时使用，且两个都必填**。格式不对或日期不存在 → 400 `BAD_REQUEST`，field 为该参数，`日期格式不正确（YYYY-MM-DD）`（同 FEAT-008） |

校验（顺序同 FEAT-002：有 `BAD_REQUEST` 问题时先报它，不再报 `VALIDATION_ERROR`；同类问题一起列在 `details`）：

| 情况 | HTTP | code | details |
|------|------|------|---------|
| `range` 值非法、日期格式错 / 不存在 | 400 | `BAD_REQUEST` | 见上表 |
| `CUSTOM` 缺 `startDate` | 400 | `VALIDATION_ERROR` | `{"field": "startDate", "message": "自定义范围需要开始日期"}` |
| `CUSTOM` 缺 `endDate` | 400 | `VALIDATION_ERROR` | `{"field": "endDate", "message": "自定义范围需要结束日期"}` |
| 非 `CUSTOM`（含不传 `range`）却带了非空的 `startDate` / `endDate` | 400 | `VALIDATION_ERROR` | `{"field": "range", "message": "只有自定义范围可以指定开始 / 结束日期"}` |
| `CUSTOM` 开始晚于结束 | 400 | `VALIDATION_ERROR` | `{"field": "endDate", "message": "开始日期不能晚于结束日期"}`（同 FEAT-008） |

### 实际生效范围

| `range` | `startDate` | `endDate` |
|---------|-------------|-----------|
| `THIS_YEAR` | `asOfDate` 所在年的 1 月 1 日 | `asOfDate` |
| `LAST_12_MONTHS` | `asOfDate` 所在月往前 11 个月的 1 日（2026-11-24 → `2025-12-01`） | `asOfDate` |
| `ALL` | 最早一条相关记录所在月的 1 日（相关记录 = 已平仓页的行、BTO / STO / BTC / STC 期权交易；按各自的归属日期）；没有任何相关记录时为 `null` | `asOfDate` |
| `CUSTOM` | 原样 | 原样（可以晚于今天） |

**月份轴**（图 A、B 共用，Q274）：从 `startDate` 所在月到 `endDate` 所在月的**每一个**美东自然月，升序，没有记录的月份也出现（数值 0）。`ALL` 且没有任何记录时为 `[]`。所以 `LAST_12_MONTHS` 恒为 12 个月、`THIS_YEAR` 为 1 月到本月；**月份数组非空不代表有记录**，空状态请看下面各图的"空"判断。

### 记录与归属（Q279）

- **已实现记录** = `GET /api/closed-trades?startDate=<startDate>&endDate=<endDate>`（不带 `type`，`ALL` 时不带日期）的全部行（期权 + 股票）；日期 = 已平仓页的日期：平仓成交时间、作废为到期日 16:00、指派 / 行权为所填日期 16:00、股票为卖出成交时间，取美东日期 / 美东自然月（FEAT-008 归属规则）。用于图 A、C、D、E。
- **权利金交易** = 期权交易中 `BTO` / `STO` / `BTC` / `STC`，按成交时间的美东日期在范围内、按美东月归属。`EXP` / `ASG` / `EXR` 和股票都不算（Q280）。用于图 B。

### 响应 `200 OK`

示例：需求验收**场景 S**，账户 A，后端时钟 2026-11-24 10:00 美东，`GET /api/statistics?range=ALL`：

```json
{
  "range": "ALL",
  "startDate": "2026-09-01",
  "endDate": "2026-11-24",
  "asOfDate": "2026-11-24",
  "monthlyRealized": {
    "closedCount": 6,
    "realizedPnlTotal": "285.00",
    "months": [
      { "month": "2026-09", "closedCount": 1, "realizedPnl": "80.00", "cumulativeRealizedPnl": "80.00" },
      { "month": "2026-10", "closedCount": 3, "realizedPnl": "-30.00", "cumulativeRealizedPnl": "50.00" },
      { "month": "2026-11", "closedCount": 2, "realizedPnl": "235.00", "cumulativeRealizedPnl": "285.00" }
    ]
  },
  "monthlyPremium": {
    "tradeCount": 10,
    "received": "875.00",
    "paid": "390.00",
    "net": "485.00",
    "months": [
      { "month": "2026-09", "tradeCount": 3, "received": "120.00", "paid": "340.00", "net": "-220.00" },
      { "month": "2026-10", "tradeCount": 3, "received": "345.00", "paid": "0.00", "net": "345.00" },
      { "month": "2026-11", "tradeCount": 4, "received": "410.00", "paid": "50.00", "net": "360.00" }
    ]
  },
  "bySymbol": [
    { "symbol": "IXQZ", "closedCount": 4, "realizedPnl": "315.00",
      "option": { "closedCount": 3, "realizedPnl": "80.00" },
      "stock": { "closedCount": 1, "realizedPnl": "235.00" } },
    { "symbol": "ZVNX", "closedCount": 1, "realizedPnl": "90.00",
      "option": { "closedCount": 1, "realizedPnl": "90.00" },
      "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "symbol": "QRTL", "closedCount": 1, "realizedPnl": "-120.00",
      "option": { "closedCount": 1, "realizedPnl": "-120.00" },
      "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "winLoss": {
    "includedCount": 4,
    "excludedCount": 2,
    "excluded": [ { "reason": "ASSIGNMENT", "count": 2 } ],
    "winCount": 3,
    "lossCount": 1,
    "breakevenCount": 0,
    "winRatePercent": "75.0",
    "averageWin": "135.00",
    "averageLoss": "-120.00",
    "winLossRatio": "1.13",
    "largestWin": "235.00",
    "largestLoss": "-120.00",
    "histogram": {
      "binWidth": "50",
      "bins": [
        { "lower": "-150", "upper": "-100", "count": 1 },
        { "lower": "-100", "upper": "-50", "count": 0 },
        { "lower": "-50", "upper": "0", "count": 0 },
        { "lower": "0", "upper": "50", "count": 0 },
        { "lower": "50", "upper": "100", "count": 2 },
        { "lower": "100", "upper": "150", "count": 0 },
        { "lower": "150", "upper": "200", "count": 0 },
        { "lower": "200", "upper": "250", "count": 1 }
      ]
    }
  },
  "endings": {
    "totalContracts": 6,
    "totalCount": 5,
    "byType": [
      { "type": "CLOSE", "contracts": 3, "count": 2, "percent": "50.0" },
      { "type": "EXPIRE", "contracts": 1, "count": 1, "percent": "16.7" },
      { "type": "ASSIGN", "contracts": 2, "count": 2, "percent": "33.3" },
      { "type": "EXERCISE", "contracts": 0, "count": 0, "percent": "0.0" }
    ]
  }
}
```

### 字段

顶层：

| 字段 | 类型 | 说明 |
|------|------|------|
| `range` | string | 实际使用的范围（不传时为 `"LAST_12_MONTHS"`） |
| `startDate` / `endDate` | string \| null | 实际生效的范围（美东日期，两端包含），见"实际生效范围"。只有 `ALL` 且没有记录时 `startDate` 为 `null` |
| `asOfDate` | string | 今天（美东），页面"截至 YYYY-MM-DD（美东）" |

**图 A `monthlyRealized`**（规则 4，Q274）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `closedCount` / `realizedPnlTotal` | number / string | 范围内已实现记录笔数 / 合计 = `GET /api/pnl-summary` 同日期范围的 `closedCount` / `realizedPnlTotal`（`ALL` 时为不带日期） |
| `months[]` | array | 月份轴每月一项：`month`（`YYYY-MM`）、`closedCount`、`realizedPnl`（该月记录之和，含指派 / 行权期权行 0.00 的笔数）、`cumulativeRealizedPnl`（从范围起点 0 开始的累计，含本月）。最后一项的累计 = `realizedPnlTotal` |
| 空 | | `closedCount` = 0 → "所选范围内没有记录" |

**图 B `monthlyPremium`**（规则 5，Q280）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `tradeCount` | number | 范围内 BTO / STO / BTC / STC 笔数 |
| `received` | string | STO、STC 的净额之和（非负） |
| `paid` | string | BTO、BTC 的净额之和，**正数表示付出**（非负，如 `"340.00"`） |
| `net` | string | `received − paid`，带符号 |
| `months[]` | array | 与图 A **相同的月份轴**，每月 `month`、`tradeCount`、`received`、`paid`、`net` |
| 空 | | `tradeCount` = 0 → "所选范围内没有记录" |

净额均为交易记录的含手续费净额（Q6）。

**图 C `bySymbol[]`**（规则 6）：每个有已实现记录的标的一项，结构同 FEAT-040 盈亏汇总的 `bySymbol`：`symbol`、`closedCount`、`realizedPnl`（期权 + 股票，Q91）、`option` / `stock`（各 `closedCount`、`realizedPnl`，提示框用）。**排序：`realizedPnl` 从高到低，相同按 `symbol` 字符序升序**（与盈亏汇总的字母序不同；条形图从上到下按数组顺序画）。各项数字 = 盈亏汇总同范围该标的的值。空数组 → "所选范围内没有记录"。

**图 D `winLoss`**（规则 7，Q275–Q278）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `includedCount` | number | 计入胜负的笔数 = 已实现记录中**除去**指派 / 行权的期权行（Q276）；股票卖出行（含指派卖出、行权卖出）照常计入；覆盖多批次的平仓算 1 笔（Q275 A） |
| `excludedCount` | number | 未计入笔数；`includedCount + excludedCount = monthlyRealized.closedCount` |
| `excluded[]` | array | 未计入的原因与笔数，只列笔数 > 0 的，顺序 `ASSIGNMENT`、`EXERCISE`。`reason`：`ASSIGNMENT`（被指派的期权行，前端文案"指派转入股票"）/ `EXERCISE`（行权的期权行，"行权转入股票"） |
| `winCount` / `lossCount` / `breakevenCount` | number | 已实现 > 0 / < 0 / = 0.00 的笔数，三者之和 = `includedCount` |
| `winRatePercent` | string \| null | `winCount ÷ includedCount × 100`，HALF_UP 1 位小数；`includedCount` = 0 时 `null`。持平计入分母 |
| `averageWin` | string \| null | 盈利笔的平均，HALF_UP 到分；没有盈利笔时 `null` |
| `averageLoss` | string \| null | 亏损笔的平均（负数），HALF_UP 到分；没有亏损笔时 `null` |
| `winLossRatio` | string \| null | `averageWin ÷ |averageLoss|`，用**上面已取整的两个平均值**相除，HALF_UP 2 位小数（135.00 ÷ 120.00 = 1.125 → `"1.13"`）；任一为 `null` 时 `null` |
| `largestWin` / `largestLoss` | string \| null | 最大单笔盈利（正）/ 最大单笔亏损（最负的一笔）；没有时 `null` |
| `histogram.binWidth` | string \| null | 组宽（整数字符串）。从 10、20、50、100、200、500、1000、2000、5000、10000…（1-2-5 序列）中取使组数 ≤ 10 的最小值（Q278）。`includedCount` = 0 时 `null` |
| `histogram.bins[]` | array | 每组 `lower`、`upper`（整数字符串，左闭右开 `[lower, upper)`）、`count`。第一组 `lower` = ⌊最小值 ÷ 组宽⌋ × 组宽，最后一组含最大值，中间空组 `count` 0，升序。组数 = ⌊最大值 ÷ 组宽⌋ − ⌊最小值 ÷ 组宽⌋ + 1。持平 0.00 落在 `[0, 组宽)`。`includedCount` = 0 时 `[]` |

`null` 的项前端显示 `—`。空：`includedCount + excludedCount` = 0 → 直方图 "所选范围内没有记录"，卡片仍显示（计入 0 笔、其余 `—`，验收 10）。

**图 E `endings`**（规则 8，Q281）：范围内的**期权**已实现记录（已平仓页期权行），按结束方式分类，多头空头合并。

| 字段 | 类型 | 说明 |
|------|------|------|
| `totalContracts` / `totalCount` | number | 四类张数之和 / 行数之和 |
| `byType[]` | array | **恒为 4 项、固定顺序**：`CLOSE`（BTC / STC 平仓）、`EXPIRE`（到期作废 `EXP`）、`ASSIGN`（被指派 `ASG`）、`EXERCISE`（行权 `EXR`）。每项 `contracts`（张数，主数值）、`count`（已平仓页行数，提示框用）、`percent`（`contracts ÷ totalContracts × 100`，HALF_UP 1 位小数；`totalContracts` = 0 时 `null`） |
| 空 | | `totalContracts` = 0 → "所选范围内没有记录" |

注意：四个 `percent` 各自取整，之和可能是 99.9 或 100.1，前端照样显示，不要调整。已过期未处理的持仓尚未结束，不在本图（在图 F）。

### 示例：自定义范围（验收 7 第 1 条）

`GET /api/statistics?range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31`（场景 S）：

```json
{
  "range": "CUSTOM",
  "startDate": "2026-10-01",
  "endDate": "2026-10-31",
  "asOfDate": "2026-11-24",
  "monthlyRealized": {
    "closedCount": 3,
    "realizedPnlTotal": "-30.00",
    "months": [
      { "month": "2026-10", "closedCount": 3, "realizedPnl": "-30.00", "cumulativeRealizedPnl": "-30.00" }
    ]
  },
  "monthlyPremium": {
    "tradeCount": 3,
    "received": "345.00",
    "paid": "0.00",
    "net": "345.00",
    "months": [
      { "month": "2026-10", "tradeCount": 3, "received": "345.00", "paid": "0.00", "net": "345.00" }
    ]
  },
  "bySymbol": [
    { "symbol": "ZVNX", "closedCount": 1, "realizedPnl": "90.00",
      "option": { "closedCount": 1, "realizedPnl": "90.00" },
      "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "symbol": "IXQZ", "closedCount": 1, "realizedPnl": "0.00",
      "option": { "closedCount": 1, "realizedPnl": "0.00" },
      "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "symbol": "QRTL", "closedCount": 1, "realizedPnl": "-120.00",
      "option": { "closedCount": 1, "realizedPnl": "-120.00" },
      "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "winLoss": {
    "includedCount": 2,
    "excludedCount": 1,
    "excluded": [ { "reason": "ASSIGNMENT", "count": 1 } ],
    "winCount": 1,
    "lossCount": 1,
    "breakevenCount": 0,
    "winRatePercent": "50.0",
    "averageWin": "90.00",
    "averageLoss": "-120.00",
    "winLossRatio": "0.75",
    "largestWin": "90.00",
    "largestLoss": "-120.00",
    "histogram": {
      "binWidth": "50",
      "bins": [
        { "lower": "-150", "upper": "-100", "count": 1 },
        { "lower": "-100", "upper": "-50", "count": 0 },
        { "lower": "-50", "upper": "0", "count": 0 },
        { "lower": "0", "upper": "50", "count": 0 },
        { "lower": "50", "upper": "100", "count": 1 }
      ]
    }
  },
  "endings": {
    "totalContracts": 4,
    "totalCount": 3,
    "byType": [
      { "type": "CLOSE", "contracts": 2, "count": 1, "percent": "50.0" },
      { "type": "EXPIRE", "contracts": 1, "count": 1, "percent": "25.0" },
      { "type": "ASSIGN", "contracts": 1, "count": 1, "percent": "25.0" },
      { "type": "EXERCISE", "contracts": 0, "count": 0, "percent": "0.0" }
    ]
  }
}
```

（组宽：最小 −120、最大 90，组宽 20 需 ⌊90/20⌋ − ⌊−120/20⌋ + 1 = 4 + 6 + 1 = 11 组 > 10，取 50：1 + 3 + 1 = 5 组。）

### 示例：默认范围（验收 7 第 2 条）

`GET /api/statistics`（不带参数，场景 S）→ `range` `"LAST_12_MONTHS"`、`startDate` `"2025-12-01"`、`endDate` `"2026-11-24"`；`monthlyRealized.months` 12 项 `2025-12` … `2026-11`，`2025-12` ~ `2026-08` 各为 `closedCount` 0、`realizedPnl` `"0.00"`、`cumulativeRealizedPnl` `"0.00"`，之后同上面"全部"示例，最后一项累计 `"285.00"`；`monthlyPremium.months` 同一 12 个月。`range=THIS_YEAR` → `startDate` `"2026-01-01"`，11 个月。B–E 数字与"全部"相同。

### 示例：空账户（验收 10）

新账户只有入金，`GET /api/statistics`：
```json
{
  "range": "LAST_12_MONTHS",
  "startDate": "2025-12-01",
  "endDate": "2026-11-24",
  "asOfDate": "2026-11-24",
  "monthlyRealized": { "closedCount": 0, "realizedPnlTotal": "0.00", "months": [ "…12 项，每项 0 / \"0.00\" / \"0.00\"…" ] },
  "monthlyPremium": { "tradeCount": 0, "received": "0.00", "paid": "0.00", "net": "0.00", "months": [ "…12 项，全 0…" ] },
  "bySymbol": [],
  "winLoss": {
    "includedCount": 0, "excludedCount": 0, "excluded": [],
    "winCount": 0, "lossCount": 0, "breakevenCount": 0,
    "winRatePercent": null, "averageWin": null, "averageLoss": null, "winLossRatio": null,
    "largestWin": null, "largestLoss": null,
    "histogram": { "binWidth": null, "bins": [] }
  },
  "endings": {
    "totalContracts": 0, "totalCount": 0,
    "byType": [
      { "type": "CLOSE", "contracts": 0, "count": 0, "percent": null },
      { "type": "EXPIRE", "contracts": 0, "count": 0, "percent": null },
      { "type": "ASSIGN", "contracts": 0, "count": 0, "percent": null },
      { "type": "EXERCISE", "contracts": 0, "count": 0, "percent": null }
    ]
  }
}
```
（`months` 处为示意，实际是 12 个对象。）`range=ALL` 时 `startDate` 为 `null`、两个 `months` 都是 `[]`。

### 错误示例

开始晚于结束（验收 7 第 3 条；前端先在表单拦下不发请求，这是兜底）：
```
GET /api/statistics?range=CUSTOM&startDate=2026-11-07&endDate=2026-11-06
```
```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "status": 400,
  "path": "/api/statistics",
  "timestamp": "2026-11-24T15:00:00Z",
  "details": [ { "field": "endDate", "message": "开始日期不能晚于结束日期" } ]
}
```

全部账户：
```json
{
  "code": "ALL_ACCOUNTS_NOT_SUPPORTED",
  "message": "此接口暂不支持全部账户，请选择一个账户",
  "status": 400,
  "path": "/api/statistics",
  "timestamp": "2026-11-24T15:00:00Z",
  "details": [ { "field": "X-Account-Id", "message": "请选择一个账户" } ]
}
```

---

## `GET /api/statistics/expiration-weeks`

图 F（规则 9，Q282、Q283）。无参数，不受时间范围影响。数据 = `GET /api/option-positions` 的全部当前持仓（含已过期未处理）。

示例（场景 S，今天 2026-11-24）：
```json
{
  "asOfDate": "2026-11-24",
  "positionCount": 3,
  "contracts": 4,
  "frozenTotal": "9500.00",
  "expiredUnprocessed": null,
  "weeks": [
    { "weekStart": "2026-12-14", "weekEnd": "2026-12-20", "positionCount": 2, "contracts": 2, "frozen": "4500.00" },
    { "weekStart": "2027-01-11", "weekEnd": "2027-01-17", "positionCount": 1, "contracts": 2, "frozen": "5000.00" }
  ]
}
```
（12-14 ~ 12-20 周：QRTL 12-18 45 P 空头 1 张冻结 4,500.00 + IXQZ 12-18 22 C 多头 1 张冻结 0.00；01-11 ~ 01-17 周：ZVNX 01-15 25 P 空头 2 张冻结 5,000.00。）

> 2026-11-24 实现阶段更正：两个示例顶层 `contracts` 原写 5 / 6 是笔误，按各组张数相加应为 **4 / 5**（1 + 1 + 2；删除作废后再加已过期组 1 张）。字段与口径不变。

删除 T5 的到期作废后（验收 9）：
```json
{
  "asOfDate": "2026-11-24",
  "positionCount": 4,
  "contracts": 5,
  "frozenTotal": "12500.00",
  "expiredUnprocessed": { "positionCount": 1, "contracts": 1, "frozen": "3000.00" },
  "weeks": [
    { "weekStart": "2026-12-14", "weekEnd": "2026-12-20", "positionCount": 2, "contracts": 2, "frozen": "4500.00" },
    { "weekStart": "2027-01-11", "weekEnd": "2027-01-17", "positionCount": 1, "contracts": 2, "frozen": "5000.00" }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `asOfDate` | string | 今天（美东），与 `GET /api/option-positions` 的 `asOfDate` 相同 |
| `positionCount` | number | 全部持仓个数（含已过期未处理）= 持仓页 `positionCount`（合约级行数） |
| `contracts` | number | 全部持仓张数之和 |
| `frozenTotal` | string | 冻结现金合计（Q283 A）= 持仓页 `frozenTotal`；= `expiredUnprocessed.frozen` + 各周 `frozen` |
| `expiredUnprocessed` | object \| null | 已过期未处理（持仓页 `expirationStatus` = `EXPIRED`，即到期日 < 今天）的一组：`positionCount`、`contracts`、`frozen`；没有时 `null`。前端排在最前 |
| `weeks[]` | array | 到期日 ≥ 今天的持仓按到期日所在**周一至周日**分组（按记录的到期日，周末 / 假日到期也按该日所在周）。只列有持仓的周，按 `weekStart` 升序。每项 `weekStart`（周一）、`weekEnd`（周日）、`positionCount`、`contracts`、`frozen`（该周持仓 `frozenCash` 之和，多头和 call 为 0.00） |

- 今天到期（`dte` = 0）的持仓在本周那一组，不在已过期组；本周早些天已过期的在已过期组。
- 柱高 = `frozen`；只有多头 / call 的周 `frozen` 为 `"0.00"`，柱高为 0 但仍出现（提示框显示持仓数、张数）。
- 周标签"MM-DD ~ MM-DD"由前端用 `weekStart` / `weekEnd` 格式化（只是日期格式，不是计算）。
- 空：`positionCount` = 0（`weeks` 为 `[]`、`expiredUnprocessed` 为 `null`、`frozenTotal` `"0.00"`）→ "当前没有期权持仓"。

错误：账户错误同上（含 `ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`）；其余只有通用错误。

---

## 验收对照（场景 S）

| 验收 | 接口 / 字段 |
|------|-------------|
| 1 图 A | `range=ALL` 的 `monthlyRealized`；= `GET /api/pnl-summary`（无参数）`closedCount` 6 / `realizedPnlTotal` `"285.00"` |
| 2 图 B | `monthlyPremium` |
| 3 图 C | `bySymbol`（IXQZ、ZVNX、QRTL 顺序）；= `pnl-summary.bySymbol` 各标的 |
| 4 图 D | `winLoss`（`excluded` `ASSIGNMENT` 2） |
| 5 图 E | `endings` |
| 6 图 F | `expiration-weeks`；`frozenTotal` = `GET /api/option-positions` 的 `frozenTotal`；换 `range` 不影响（另一个接口） |
| 7 范围 | 上面"自定义""默认范围"示例；开始晚于结束 → 400 `VALIDATION_ERROR` `endDate` |
| 8 账户独立 | 账户 B：`monthlyRealized.months` 中 `2026-11` 为 1 笔 `"500.00"`（其余月 0）；`expiration-weeks` `positionCount` 0。`ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`，前端不发请求 |
| 9 自动刷新 | 重新请求两个接口：图 A `2026-10` −120.00（2 笔），累计 80.00 / −40.00 / 195.00；D 计入 3、胜率 `"66.7"`、`averageWin` `"157.50"`；E `EXPIRE` 0 张；F 见上第二个示例 |
| 10 空状态 | 上面"空账户"示例 |

## 前端注意

- **自动刷新**：两个接口的数据在任何交易、平仓、到期处理（作废 / 指派 / 行权 / 批量作废 / 调整到期日）、修改、删除、股票录入后都会变，请把它们加进现有的写操作后失效（invalidate）列表。
- 月份数组非空不代表有记录（预设范围恒有 12 / N 个月），空状态按各图的"空"字段判断。
- 图 C 数组已按盈亏从高到低排好，直接按顺序画，不要再排序。
- 图 B `paid` 是正数（付出金额）；要画成负向柱时由前端改方向显示，不要用它做计算。
- 图 E `byType` 恒 4 项，`percent` 可能为 `null`（无数据）；图例显示张数和占比。
- 金额显示用统一格式化 util；盈亏正绿负红（`realizedPnl`、`cumulativeRealizedPnl`、`net`、D 的平均 / 最大值）。
- 地址栏参数建议直接用 `range` / `startDate` / `endDate`（与接口同名），切换到非自定义范围时去掉日期参数，否则后端返回 400。

## 实现备注（backend，契约阶段的计划）

- 新包 `com.optionmgr.statistics`：`StatisticsController`（两个 GET）、`StatisticsService`（复用 FEAT-006 / 040 已平仓记录的生成与 FEAT-003 持仓重放，不重复实现盈亏）、domain 中纯函数计算月份轴、累计、直方图组宽、胜率 / 比值取整、周分组（不依赖 Spring，单元测试覆盖）。
- 无迁移、无新表；新增错误情况全部用通用码（`BAD_REQUEST`、`VALIDATION_ERROR`）和已有的 `ALL_ACCOUNTS_NOT_SUPPORTED`，不新增错误码。
