# FEAT-066 区间盈亏的说明和拆分

> **FEAT-068 修订**：`breakdown` 新增 `dividends`、`interest`（没有时 `null`），`total.pnl` 和 `unclassified` 的等式都加上这两项；以 FEAT-068 的等式为准。见 [FEAT-068.md](FEAT-068.md)。

> **FEAT-067 修订**：`breakdown` 新增 `accountFees`（区间内的费用，没有时 `null`），`total.pnl` 和 `unclassified` 的等式都加上这一项；下文的等式以 FEAT-067 为准。见 [FEAT-067.md](FEAT-067.md)。

需求：`docs/requirements/FEAT-066-range-pnl-breakdown.md`；Q359 = B（给出期初和期末的未实现盈亏）。标的和账户名均为虚构，数字与需求场景 W 一致。

**兼容性一览**

| 项 | 变化 |
|----|------|
| `GET /api/account-value-history`（[FEAT-064](FEAT-064.md)） | `summary` 新增一个字段 `breakdown`（object \| null）。**纯新增**，已有字段、参数、错误都不变 |
| 其它接口、MCP、数据库、测试支持 | 不变。没有新端点、新错误码、迁移 |

**为什么扩展而不是新接口**
- 卡片的 `rangePnl` 和拆分必须来自同一次计算。放在同一个响应里，两者由同一个事务、同一次重放、同两个点得出。若分成两个请求，中间有写入或行情更新时页面会不一致。
- 拆分所需的数据（每日持仓、成本、所用价格）本来就在这次计算里，不增加收盘价查询；响应只多一个小对象。
- 前端沿用现有请求和缓存，修改记录后卡片和拆分一起更新。没有单独的"拆分加载失败"：请求失败就是整个页面的失败，按 FEAT-064 现有方式处理。

---

## `summary.breakdown`

请求、`range` / `startDate` / `endDate`、`X-Account-Id`（含 `ALL`）、错误全部同 FEAT-064。

有总值的点少于 2 个时 `breakdown` 为 `null`，与 `rangePnl`、`rangePnlFromDate`、`rangePnlToDate` 同时为 `null`；不是错误。

| 字段 | 类型 | 说明 |
|------|------|------|
| `from` | object | 期初：范围内第一个有总值的点。`from.date` = `rangePnlFromDate` |
| `to` | object | 期末：范围内最后一个有总值的点。`to.date` = `rangePnlToDate` = `latest.date` |
| `change` | object | 期末 − 期初：`totalValue`、`netInvested`、`cumulativePnl`。`change.cumulativePnl` = `rangePnl` |
| `stock` / `option` / `total` | object | 表二的股票 / 期权 / 合计行，结构相同，见下 |
| `pendingFraction` | string \| null | "待入账零股"行的合计列 = 期初待入账零股成本 − 期末待入账零股成本。为 0 时 `null`（不显示这一行） |
| `unclassified` | string \| null | "未归类差额"行的合计列。为 0 时 `null`；正常数据总是 `null` |

**`from` / `to`**：`date`、`status`（`OK` / `ESTIMATED`，不会是 `GAP`）、`totalValue`、`netInvested`、`cumulativePnl`，与 `points` 中该点逐字相同。

**`stock` / `option` / `total`**

| 字段 | 类型 | 说明 |
|------|------|------|
| `realizedPnl` | string | 已实现 |
| `unrealizedPnlChange` | string | 未实现的变化 = `unrealizedPnlTo` − `unrealizedPnlFrom` |
| `unrealizedPnlFrom` / `unrealizedPnlTo` | string | 期初 / 期末的未实现盈亏（Q359） |
| `pnl` | string | 合计列 |

- `stock`、`option`：`pnl` = `realizedPnl` + `unrealizedPnlChange`。没有股票或期权时全部是 `"0.00"`，对象不为 `null`。
- `total`：`realizedPnl` 和三个 `unrealized*` = 股票 + 期权；**`total.pnl` = 股票 + 期权 + `pendingFraction` + `unclassified` = `rangePnl`**。所以有这两行时，`total.pnl` ≠ `total.realizedPnl` + `total.unrealizedPnlChange`，相差的就是那两行。
- 金额均为 scale 2 的字符串，负数用 ASCII `-`，没有 `+` 号（同 FEAT-064）。前端不做任何加减。

---

## 计算规则

### 哪些已实现算在区间内
每条记录按 `tradedAt` 的**美东日期**归日，条件是 `from.date` < 日期 ≤ `to.date`（日历日）。等于 `GET /api/pnl-summary?startDate=<from.date + 1 天>&endDate=<to.date>` 的 `option.realizedPnl` / `stock.realizedPnl`（单账户与 `ALL` 都成立）。注意用的是 `to.date`，不是用户选的 `endDate`：自定义到周日时，周末的记录不在区间内，因为期末是周五。

与盈亏汇总逐类核对过，归日一致：

| 记录 | 存储的时间 | 两边的日期 |
|------|------------|------------|
| BTC / STC、股票卖出 | 用户填的美东时间，16:20 之后也可以 | 该时间的美东日期。`from.date` 当天 16:20 后的记录在期初里，`to.date` 当天 16:20 后的在区间里 |
| 作废 | 到期日 16:00（录入可以更晚） | 到期日 |
| 被指派 / 行权，及其生成的股票卖出 | 所填日期 16:00 | 所填日期 |
| 零股现金 | 到账日 16:00 | 到账日 |
| 周末、休市日的以上记录 | 同上，不移到交易日 | 自然日；进入下一个交易日的点，区间跨过它就计入 |

`from.date + 1` 可能是周末，这正是需要的：周五期初、周一期末时，周末的记录要计入。盈亏汇总用 [开始日 00:00, 结束日次日 00:00) 美东时刻筛选，账户历史用美东日期比较，两者等价，夏令时切换日也一样。

### 归类
- 期权：BTC、STC、`EXP`、`ASG`、`EXR`。指派 / 行权的权利金在这里（FEAT-061）。`SPLIT_REMOVE` 已实现为 0，不是已实现记录。
- 股票：`SELL`、`ASSIGN_SELL`、`EXERCISE_SELL`、`FRACTION_CASH`（到账金额 − 零股成本）。指派费 / 行权费在股票一侧（Q329）。
- 调整后合约属于期权行。

### 未实现
某点的未实现 = 该点各持仓的未实现之和，持仓、成本和价格都是该点算总值时用的那一份（FEAT-064「价格规则」，含沿用的估算价）：
- 股票：市值 − 剩余成本（拆股扣出的零股成本不在其中）；
- 期权：开仓净额（空头 +、多头 −）+ 市值（空头为负）。

### 待入账零股
从拆股生效日到现金到账日前一天，日终都有待入账成本；到账日当天日终为 0。期初和期末都有且金额相同时变化为 0，不显示。

### 取整
**只在已有的两处取整**，都是 HALF_UP 到分：
1. 市值：每个账户的每个持仓各自取整（FEAT-017 / FEAT-064 同一段代码），未实现由取整后的市值得出；
2. 成本：部分卖出的批次成本、拆股零股成本，在重放时取整，余数留在剩余成本里（Q69 / Q87 / Q317）。

之后全是两位小数的精确加减，**这个拆分不再取整**（用 `Money.of`，超过两位小数会抛异常而不是悄悄舍入）。`ALL` 先按账户算好再相加，不合并持仓后重算。所以各行之和精确到分，没有尾差需要分摊。

### 为什么一定对得上
每个账户每天日终：

```
累计盈亏 = 股票累计已实现 + 期权累计已实现 + 股票未实现 + 期权未实现 − 待入账零股成本
```

现金里的每一笔不是入金 / 出金，就是期权净额、买卖股票或零股现金；期权净额要么已实现，要么还在持仓的开仓净额里；股票付出的钱（以及转入成本，它同时计入净投入）要么已卖出，要么在剩余成本里，要么是待入账零股。两个点的这个等式相减就是表二。

**核对**：`unclassified` = `rangePnl` −（`stock.pnl` + `option.pnl` + 待入账零股变化）。它由总值一侧（现金 + 市值 − 净投入）减去重放一侧得出，两侧的来源不同，所以是真正的核对。不为 0 时写一条 WARN 日志（账户 id、两个日期、差额），接口照常返回 200。

---

## 示例

以下为测试甲，除注明外账户只有场景 W 的记录，今天是 2026-12-18，收盘已记录。

**验收 1**：`GET /api/account-value-history?range=CUSTOM&startDate=2026-12-14&endDate=2026-12-15`（完整响应）
```json
{
  "asOfDate": "2026-12-18",
  "range": "CUSTOM",
  "startDate": "2026-12-14",
  "endDate": "2026-12-15",
  "firstValuedDate": "2026-12-14",
  "lastValuedDate": "2026-12-18",
  "summary": {
    "valuedCount": 2,
    "estimatedCount": 0,
    "gapCount": 0,
    "latest": { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "netInvested": "28000.00", "cumulativePnl": "-71.95" },
    "rangePnl": "-120.65",
    "rangePnlFromDate": "2026-12-14",
    "rangePnlToDate": "2026-12-15",
    "breakdown": {
      "from": { "date": "2026-12-14", "status": "OK", "totalValue": "30048.70", "netInvested": "30000.00", "cumulativePnl": "48.70" },
      "to": { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "netInvested": "28000.00", "cumulativePnl": "-71.95" },
      "change": { "totalValue": "-2120.65", "netInvested": "-2000.00", "cumulativePnl": "-120.65" },
      "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-150.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "-100.00", "pnl": "-150.00" },
      "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-39.35", "unrealizedPnlFrom": "-1.30", "unrealizedPnlTo": "-40.65", "pnl": "29.35" },
      "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "-189.35", "unrealizedPnlFrom": "48.70", "unrealizedPnlTo": "-140.65", "pnl": "-120.65" },
      "pendingFraction": null,
      "unclassified": null
    }
  },
  "points": [
    { "date": "2026-12-14", "status": "OK", "totalValue": "30048.70", "cash": "25268.70", "stockMarketValue": "5050.00",
      "optionMarketValue": "-270.00", "netInvested": "30000.00", "cumulativePnl": "48.70", "reasons": [] },
    { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "cash": "23188.05", "stockMarketValue": "4900.00",
      "optionMarketValue": "-160.00", "netInvested": "28000.00", "cumulativePnl": "-71.95", "reasons": [] }
  ]
}
```

下面只列 `summary.breakdown`。

**验收 2**（指派，12-16 ~ 12-18；`gapCount` 1，12-17 是缺口）
```json
{
  "from": { "date": "2026-12-16", "status": "OK", "totalValue": "28078.05", "netInvested": "28000.00", "cumulativePnl": "78.05" },
  "to": { "date": "2026-12-18", "status": "OK", "totalValue": "28088.05", "netInvested": "28000.00", "cumulativePnl": "88.05" },
  "change": { "totalValue": "10.00", "netInvested": "0.00", "cumulativePnl": "10.00" },
  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-200.00", "unrealizedPnlFrom": "100.00", "unrealizedPnlTo": "-100.00", "pnl": "-200.00" },
  "option": { "realizedPnl": "119.35", "unrealizedPnlChange": "90.65", "unrealizedPnlFrom": "-90.65", "unrealizedPnlTo": "0.00", "pnl": "210.00" },
  "total": { "realizedPnl": "119.35", "unrealizedPnlChange": "-109.35", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "-100.00", "pnl": "10.00" },
  "pendingFraction": null,
  "unclassified": null
}
```

**验收 6**（`X-Account-Id: ALL`，测试甲 + 测试乙，12-14 ~ 12-15；期初时测试乙还没有记录，按 0 计）
```json
{
  "from": { "date": "2026-12-14", "status": "OK", "totalValue": "30048.70", "netInvested": "30000.00", "cumulativePnl": "48.70" },
  "to": { "date": "2026-12-15", "status": "OK", "totalValue": "29323.05", "netInvested": "29380.00", "cumulativePnl": "-56.95" },
  "change": { "totalValue": "-725.65", "netInvested": "-620.00", "cumulativePnl": "-105.65" },
  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-135.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "-85.00", "pnl": "-135.00" },
  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-39.35", "unrealizedPnlFrom": "-1.30", "unrealizedPnlTo": "-40.65", "pnl": "29.35" },
  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "-174.35", "unrealizedPnlFrom": "48.70", "unrealizedPnlTo": "-125.65", "pnl": "-105.65" },
  "pendingFraction": null,
  "unclassified": null
}
```

**验收 7**（测试丙）

12-15 ~ 12-16，拆股当天，零股现金未到账：
```json
{
  "from": { "date": "2026-12-15", "status": "OK", "totalValue": "2069.35", "netInvested": "2000.00", "cumulativePnl": "69.35" },
  "to": { "date": "2026-12-16", "status": "OK", "totalValue": "2033.35", "netInvested": "2000.00", "cumulativePnl": "33.35" },
  "change": { "totalValue": "-36.00", "netInvested": "0.00", "cumulativePnl": "-36.00" },
  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-26.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "24.00", "pnl": "-26.00" },
  "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "30.00", "unrealizedPnlFrom": "19.35", "unrealizedPnlTo": "49.35", "pnl": "30.00" },
  "total": { "realizedPnl": "0.00", "unrealizedPnlChange": "4.00", "unrealizedPnlFrom": "69.35", "unrealizedPnlTo": "73.35", "pnl": "-36.00" },
  "pendingFraction": "-40.00",
  "unclassified": null
}
```
12-16 ~ 12-18，零股现金 41.00 在 12-18 到账：
```json
{
  "from": { "date": "2026-12-16", "status": "OK", "totalValue": "2033.35", "netInvested": "2000.00", "cumulativePnl": "33.35" },
  "to": { "date": "2026-12-18", "status": "OK", "totalValue": "2086.35", "netInvested": "2000.00", "cumulativePnl": "86.35" },
  "change": { "totalValue": "53.00", "netInvested": "0.00", "cumulativePnl": "53.00" },
  "stock": { "realizedPnl": "1.00", "unrealizedPnlChange": "12.00", "unrealizedPnlFrom": "24.00", "unrealizedPnlTo": "36.00", "pnl": "13.00" },
  "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "0.00", "unrealizedPnlFrom": "49.35", "unrealizedPnlTo": "49.35", "pnl": "0.00" },
  "total": { "realizedPnl": "1.00", "unrealizedPnlChange": "12.00", "unrealizedPnlFrom": "73.35", "unrealizedPnlTo": "85.35", "pnl": "53.00" },
  "pendingFraction": "40.00",
  "unclassified": null
}
```
12-15 ~ 12-18，两端都没有待入账：
```json
{
  "from": { "date": "2026-12-15", "status": "OK", "totalValue": "2069.35", "netInvested": "2000.00", "cumulativePnl": "69.35" },
  "to": { "date": "2026-12-18", "status": "OK", "totalValue": "2086.35", "netInvested": "2000.00", "cumulativePnl": "86.35" },
  "change": { "totalValue": "17.00", "netInvested": "0.00", "cumulativePnl": "17.00" },
  "stock": { "realizedPnl": "1.00", "unrealizedPnlChange": "-14.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "36.00", "pnl": "-13.00" },
  "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "30.00", "unrealizedPnlFrom": "19.35", "unrealizedPnlTo": "49.35", "pnl": "30.00" },
  "total": { "realizedPnl": "1.00", "unrealizedPnlChange": "16.00", "unrealizedPnlFrom": "69.35", "unrealizedPnlTo": "85.35", "pnl": "17.00" },
  "pendingFraction": null,
  "unclassified": null
}
```

**其余验收的数字**（"期初 → 期末"是未实现）

| 验收 | 范围 | `rangePnl` | 股票：已实现 / 变化（期初 → 期末）/ 合计 | 期权：已实现 / 变化（期初 → 期末）/ 合计 |
|------|------|-----------|------|------|
| 3 | 全部（12-14 → 12-18） | `39.35` | `0.00` / `-150.00`（`50.00` → `-100.00`）/ `-150.00` | `188.05` / `1.30`（`-1.30` → `0.00`）/ `189.35` |
| 4 | 12-14 ~ 12-15，另有 12-14 18:00 买入 | `-135.65` | `0.00` / `-165.00`（`45.00` → `-120.00`）/ `-165.00` | `68.70` / `-39.35`（`-1.30` → `-40.65`）/ `29.35` |
| 5 | 12-14 ~ 12-15，BTC 改为 90.65 | `-130.65` | 同验收 1 | `58.70` / `-39.35`（`-1.30` → `-40.65`）/ `19.35` |
| 5 | 12-16 ~ 12-18，指派未录入 | `10.00` | `0.00` / `100.00`（`100.00` → `200.00`）/ `100.00` | `0.00` / `-90.00`（`-90.65` → `-180.65`）/ `-90.00` |
| 8 | 12-16 ~ 12-18，期初估算（`from.status` `ESTIMATED`，`from.totalValue` `28128.05`） | `-40.00` | `0.00` / `-200.00`（`100.00` → `-100.00`）/ `-200.00` | `119.35` / `40.65`（`-40.65` → `0.00`）/ `160.00` |

**验收 9**（自定义 12-17 ~ 12-18，只有 12-18 有总值）：
```json
{ "valuedCount": 1, "estimatedCount": 0, "gapCount": 1,
  "latest": { "date": "2026-12-18", "status": "OK", "totalValue": "28088.05", "netInvested": "28000.00", "cumulativePnl": "88.05" },
  "rangePnl": null, "rangePnlFromDate": null, "rangePnlToDate": null, "breakdown": null }
```
没有任何记录的账户：`breakdown` 同样为 `null`，其余同 FEAT-064。

---

## 实现说明（backend 自用，qa 参考）
- `AccountHistory` 的日终阶梯增加：每个标的的剩余成本、待入账零股成本、股票 / 期权累计已实现。都从已有的一次重放得出，`StockReplay`、`ContractReplay` 不改：剩余成本 = 逐步累加（批次 + 金额，卖出 − `soldCost`，拆股 − 零股成本）。
- `FRACTION_CASH` 不进 `StockReplay`，需要另外传入（`splitTradeId`、到账时间、金额），用于结清待入账并计已实现。
- `DayValue` 带上述分项，跨账户相加方式同现有金额；`GAP` 点没有未实现。
- 拆分是"期初点、期末点 → 结果"的纯函数，`rangePnl` 用同两个点，`performance/domain` 不依赖 Spring。日志由 service 写。
- "未归类差额"用正常接口造不出来，用 domain 单元测试覆盖（传入一条没有对应交易的现金流水）；qa 只需断言它为 `null`。
- 测试的时钟和假行情同 FEAT-064。验收 8：12-16 的假行情里不放 40P。
