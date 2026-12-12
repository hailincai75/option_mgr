# FEAT-028 股票拆股 / 合股（零股待入账、零股现金入账）

> **FEAT-062 修订**：试算 / 保存请求新增 `optionAdjustments[]`，拆股明细对象新增 `options[]`；**R6 `STOCK_SPLIT_OPEN_OPTIONS` 取消**（保存与期权写操作都不再返回），拆股时点的未平期权改为移除旧合约（`SPLIT_REMOVE`）并结转到调整后合约（`SPLIT_OPEN`）；保存新增 422 `STOCK_SPLIT_LATER_OPTION_RECORDS` / `STOCK_SPLIT_OPTION_SYMBOL_REQUIRED` / `STOCK_SPLIT_OPTION_ADJUSTMENT_INVALID` / `STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS`；删除新增 422 `STOCK_SPLIT_ADJUSTED_OPTION_USED` 和恢复旧持仓后的重放检查，审计 `before` 新增 `options`；R7 锁定扩展到期权记录（期权文案）。见 [FEAT-062.md](FEAT-062.md)。

口径：需求 [FEAT-028](../requirements/FEAT-028-stock-split.md) 规则 1–12，Q315–Q324（按需求文件中的推荐：Q315 A 按账户 + 标的、Q316 A 生效日 09:30 排在同一时刻其它记录之后、Q317 A 零股从最早一批扣且成本按比例分出、Q318 A 零股待现金入账、Q319 A 不支持小数股、Q320 A 有期权先拒绝、Q321 A 拆股时点前锁定、Q322 A 只能删最近一次、Q323 A 入账记在到账日 16:00、Q324 A 持仓页入口）；沿用 Q15、Q19、Q53、Q60、Q69 / Q87、Q70、Q78、Q86、Q88、Q296。

示例中 ZEXA 是虚构标的，账户 2 / 3 是虚构账户，金额虚构。所有接口都要求 `X-Account-Id`（FEAT-033）；写接口（含试算，它是 `POST`）收到 `ALL` → 400 `ALL_ACCOUNTS_READ_ONLY`，`GET /api/stock-splits/{id}` 收到 `ALL` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`。已有的只读列表在 `ALL` 下照常带出新类型 / 新字段（只显示，Q 需求"全部账户：只显示"）。

**FEAT-062 预留**：本文件的试算、保存请求以后会增加 `optionAdjustments`，拆股明细对象会增加 `options[]`，R6（`STOCK_SPLIT_OPEN_OPTIONS`）会被 FEAT-062 的处理取代。FEAT-028 中请求带 `optionAdjustments` 会被忽略（未知字段），响应没有 `options`。

---

## 兼容性一览

| 接口 | 新增（兼容） | **行为变化** |
|------|-------------|-------------|
| **新** `POST /api/stock-splits/preview` | 试算（不保存） | — |
| **新** `POST /api/stock-splits`、`GET` / `PUT` / `DELETE /api/stock-splits/{id}` | 保存、查询、改备注、删除拆股 / 合股 | — |
| **新** `POST` / `PUT` / `DELETE /api/stock-splits/{id}/fraction-cash` | 零股现金入账、修改、删除 | — |
| 股票记录表示（`/api/stock-trades/**`，含 `ALL` 列表） | `type` 新取值 `SPLIT`、`FRACTION_CASH`；新字段 `fractionalShares`、`split`、`splitTradeId` | 新类型的 `shares`、`amount`（`SPLIT`）、`pricePerShare`（`SPLIT`）为 `null`；列表 `type` 文案变长；同一时间 `SPLIT` 排在其它记录之上 |
| `POST` / `PUT` / `DELETE /api/stock-trades…` | — | 拆股时点及之前的记录 → 422 `STOCK_SPLIT_LOCKED`（R7）；对 `SPLIT` / `FRACTION_CASH` 的 `PUT` / `DELETE` → 422 `STOCK_TRADE_FROM_SPLIT`；`POST` 带这两种 `type` → 400 |
| 期权写接口（开仓、平仓、修改、删除、到期作废 / 批量、被指派、行权、调整到期日） | — | 使某个拆股时点出现未平期权 → 422 `STOCK_SPLIT_OPEN_OPTIONS`（R6）；被指派 / 行权生成或删除拆股时点及之前的股票记录 → 422 `STOCK_SPLIT_LOCKED`（R7） |
| `GET /api/stock-positions`（含 `ALL`） | 行新字段 `pendingFractionalShares`、`pendingFractions[]`；`lots[]` 新字段 `splitAdjustments[]` | 只有待入账零股、持股为 0 的标的**也有一行**（`shares` 0、`averageCost` `null`、`lots` `[]`）；`positionCount` 不再一定等于 `positions` 长度 |
| `GET /api/stock-trades/lot-choices`、`/{id}/lot-choices` | — | 字段不变；拆股时点之后的剩余股数 / 成本为调整后的值 |
| `GET /api/closed-trades`（含 `ALL`） | 股票行 `action` 新取值 `FRACTION_CASH`；行新字段 `fractionalShares`、`splitTradeId` | `FRACTION_CASH` 行 `shares`、`soldLots` 为 `null` |
| `GET /api/pnl-summary`、`GET /api/dashboard`、`GET /api/positions/underlying-summary`、`GET /api/statistics` | — | 零股现金计入股票笔数与已实现（按到账日） |
| `GET /api/cash/ledger`（含 `ALL`）、`GET /api/cash/summary` | `sourceType` 新取值 `STOCK_FRACTION_CASH` | — |
| `GET /api/audit-log` | `objectType` 仍为 `STOCK_TRADE`；新的 `summary` / `before` / `after` 格式（见「审计」） | — |
| `GET /api/positions/unrealized-summary`、`greeks-summary`、`underlying-summary` | — | 持股为 0 的股票行不计入（行数、组、Delta） |

不变：期权持仓、期权交易列表（FEAT-062 才有新记录类型）、FEAT-039 覆盖检查口径（待入账零股不算持股、不参与覆盖）、现金检查口径。

---

## 概念

- **拆股记录**（规则 1）：账户 + 标的 + 生效日 `effectiveDate` + 比例 `ratioOld : ratioNew`（每 `ratioOld` 股变成 `ratioNew` 股；8 并 1 = `8 : 1`，1 拆 2 = `1 : 2`）。`ratioNew < ratioOld` 为合股（`kind` = `REVERSE_SPLIT`），否则为拆股（`SPLIT`）。不填现金。存为一条股票记录（`type` `SPLIT`，股票记录 id 序列，与其它股票记录 id 不重复），比例等明细另存。
- **拆股时点**（规则 2，Q316）：`effectiveAt` = 生效日美东 09:30。重放顺序：排在 `tradedAt` = 09:30 整的**所有**其它记录之后（不看录入顺序）；09:30 之后的记录在它之后。即排序键为 `(tradedAt, SPLIT 排最后, id)`。
- **H / N / f**（规则 3）：H = 拆股时点持股（各批次剩余股数之和，不含待入账零股）；N = ⌊H × new ÷ old⌋；f = H × new ÷ old − N（精确分数，分母为 `ratioOld`；JSON 中 `fractionalShares` 为 HALF_UP 4 位的显示值，计算一律用精确分数）。
- **批次分配**（规则 4，Q317）：拆股时点剩余股数 > 0 的批次按 `(tradedAt, id)`（FIFO）排列。除最早一批外，每批新股数 = ⌊剩余股数 × new ÷ old⌋，剩余成本不变；最早一批新股数 = N − 其余之和。f > 0 时：零股成本 = 最早一批剩余成本 × f ÷（最早一批新股数 + f），HALF_UP 到分；最早一批剩余成本减去零股成本。新股数为 0 的批次即扣完（不再出现在持仓批次中）。批次 id（`tradeId`）不变，之后的卖出、FEAT-054 `selectedLots` 用调整后的股数。
  - **主会话已确认（文末第 1 条）**：除最早一批外，新股数为 0 的批次的剩余成本**并入最早一批**（在计算零股成本之前），以保证规则 7"整股总成本 = 调整前总成本 − 零股成本"。
- **待入账零股**（规则 5，Q318 / Q319）：f > 0 时生成，挂在拆股记录上：股数 f、零股成本、来源批次（最早一批）。不算持股、可卖股数、覆盖股数，不计市值、未实现，不产生现金和盈亏。每条拆股最多一个。
- **零股现金**（规则 6，Q323）：对待入账零股填到账金额 → 生成一条股票记录 `type` `FRACTION_CASH`（时间 = 到账日美东 16:00）+ 一条现金流水 `STOCK_FRACTION_CASH`：实收 = 金额、成本 = 零股成本、已实现 = 实收 − 成本。像股票卖出一样进入已平仓、盈亏汇总、首页、资金流水、统计。不改变持股和批次（零股成本在保存拆股时已经从批次中减去）。
- **锁定**（规则 10，Q321）：该账户该标的存在拆股记录时，`tradedAt ≤ effectiveAt`（含 09:30 整）的股票记录（`BUY` / `SELL` / `TRANSFER_IN` / `ASSIGN_*` / `EXERCISE_*`）不能新增、修改、删除，也不能把时间改进这个范围 → 422 `STOCK_SPLIT_LOCKED`（R7）。有多条拆股时以**最近一次**（`effectiveAt` 最大）为界。`FRACTION_CASH` 不受锁定（不改变持股和批次）。新的拆股记录的生效日必须晚于该标的最近一次拆股的生效日（否则 R7，见「保存」第 3 步）。
- **之后的记录**（规则 10）：拆股时点之后的股票记录照常录入、修改、删除，按调整后的批次重放（Q15、FEAT-054、FEAT-039 E2 / E3 不变）。
- **多次拆股**：同一标的每次各自不同生效日；后一次按前一次调整后的整股批次计算（待入账零股不参与）。

### 显示格式（用于 `message` 和 `ratioLabel`）
- `ratioLabel`：`合股 8 : 1` / `拆股 1 : 2`（冒号两侧各一个空格）。
- 时间：美东 `YYYY-MM-DD HH:mm`；日期 `YYYY-MM-DD`；金额千分位 2 位小数、负数 `−`（U+2212）；零股 4 位小数。
- 期权持仓描述（R6）：`<到期日> <行权价去尾零><C|P> <空头|多头> <张数> 张`，如 `2026-12-18 10C 空头 1 张`；多个用 `、` 连接，按 到期日 → 行权价 → C 在 P 前 排序。
- 股票记录描述（R8）：`<时间> <类型名> <股数> 股`，类型名 `买入` / `卖出` / `转入` / `指派买入` / `指派卖出` / `行权买入` / `行权卖出`；转入只写日期，如 `2026-12-08 10:00 卖出 5 股`、`2026-12-08 转入 10 股`；之后的拆股写 `<生效日> <ratioLabel>`，如 `2026-12-10 拆股 1 : 2`。

---

## 请求字段（试算与保存共用）

```json
{
  "symbol": "ZEXA",
  "effectiveDate": "2026-12-07",
  "ratioOld": 8,
  "ratioNew": 1,
  "note": null
}
```

| 字段 | 类型 | 规则（400 `VALIDATION_ERROR`，`details[].field` = 字段名） |
|------|------|------|
| `symbol` | string | 必填，规范化与文案同 FEAT-011：`标的不能为空`、`标的只能包含字母、数字和点`、`标的最多 10 个字符` |
| `effectiveDate` | string | 必填，美东日期 `YYYY-MM-DD`：`生效日不能为空`；格式不对 / 日期不存在 → 400 `BAD_REQUEST`。**R1** 晚于今天（服务器当前时间的美东日期）：`生效日不能晚于今天（2026-12-08）`；**R2** 等于今天且当前美东时间早于 09:30：`生效日为今天时，美东 09:30 起才能记录`。不检查周末、假日 |
| `ratioOld` / `ratioNew` | number | 必填：`比例不能为空`。**R5** 不是 1–1000 的整数（0、负数、`1.5`、`1001`），或两者相等：`比例两边须为 1–1000 的整数且不相等`（不相等时报在 `ratioNew`；范围 / 整数问题报在出问题的字段）。不是数字 → 400 `BAD_REQUEST` |
| `note` | string | 可选，最多 500 字符：`备注最多 500 个字符`；`null` / 空白保存为 `null`。试算忽略 |

与 FEAT-011 相同：先做请求体本身的校验，全部通过后再检查 R1 / R2。

---

## 拆股明细对象（试算响应、`SPLIT` 股票记录的 `split` 字段共用）

验收 1 / 2（场景 S：T1 = 股票记录 #1，T2 = #2，S1 = #3）：

```json
{
  "kind": "REVERSE_SPLIT",
  "ratioOld": 8,
  "ratioNew": 1,
  "ratioLabel": "合股 8 : 1",
  "effectiveDate": "2026-12-07",
  "effectiveAt": "2026-12-07T14:30:00Z",
  "effectiveAtLocal": "2026-12-07T09:30:00",
  "sharesBefore": 124,
  "sharesAfter": 15,
  "costBefore": "1172.00",
  "costAfter": "1132.87",
  "averageCostAfter": "75.5247",
  "fraction": {
    "fractionalShares": "0.5000",
    "cost": "39.13",
    "sourceLot": {
      "tradeId": 1,
      "type": "TRANSFER_IN",
      "tradedAt": "2026-10-01T04:00:00Z",
      "tradedAtLocal": "2026-10-01T00:00:00",
      "tradeDate": "2026-10-01"
    },
    "status": "PENDING",
    "cashTradeId": null,
    "cashAmount": null,
    "receivedDate": null,
    "realizedPnl": null
  },
  "lots": [
    {
      "tradeId": 1,
      "type": "TRANSFER_IN",
      "tradedAt": "2026-10-01T04:00:00Z",
      "tradedAtLocal": "2026-10-01T00:00:00",
      "tradeDate": "2026-10-01",
      "sharesBefore": 90,
      "costBefore": "900.00",
      "sharesAfter": 11,
      "costAfter": "860.87",
      "costPerShareAfter": "78.2609",
      "fractionSource": true
    },
    {
      "tradeId": 2,
      "type": "BUY",
      "tradedAt": "2026-11-10T15:00:00Z",
      "tradedAtLocal": "2026-11-10T10:00:00",
      "tradeDate": null,
      "sharesBefore": 34,
      "costBefore": "272.00",
      "sharesAfter": 4,
      "costAfter": "272.00",
      "costPerShareAfter": "68.0000",
      "fractionSource": false
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `kind` | string | `REVERSE_SPLIT`（合股）/ `SPLIT`（拆股） |
| `ratioOld` / `ratioNew` | number | 比例 |
| `ratioLabel` | string | `合股 8 : 1` / `拆股 1 : 2`（直接显示） |
| `effectiveDate` | string | 生效日 |
| `effectiveAt` / `effectiveAtLocal` | string | 拆股时点（生效日美东 09:30；UTC / 美东本地） |
| `sharesBefore` | number | H |
| `sharesAfter` | number | N（可为 0） |
| `costBefore` | string | 拆股时点各批次剩余成本之和，scale 2 |
| `costAfter` | string | 调整后整股总成本 = `costBefore − fraction.cost`（无零股时 = `costBefore`），scale 2 |
| `averageCostAfter` | string \| null | `costAfter ÷ sharesAfter`，HALF_UP 4 位，仅显示；`sharesAfter` 为 0 → `null` |
| `fraction` | object \| null | 零股；f = 0 时 `null` |
| `fraction.fractionalShares` | string | f，HALF_UP 4 位（如 `"0.5000"`、`"0.6250"`、`"0.3333"`） |
| `fraction.cost` | string | 零股成本，scale 2（规则 4） |
| `fraction.sourceLot` | object | 来源批次（最早一批）：`tradeId`、`type`、`tradedAt`、`tradedAtLocal`、`tradeDate`（同 FEAT-054 批次格式；即使该批次被扣完也给出） |
| `fraction.status` | string \| null | `PENDING`（待现金入账）/ `SETTLED`（已入账）；试算为 `null` |
| `fraction.cashTradeId` | number \| null | 已入账：`FRACTION_CASH` 股票记录 id；否则 `null` |
| `fraction.cashAmount` | string \| null | 已入账：到账金额；否则 `null` |
| `fraction.receivedDate` | string \| null | 已入账：到账日期；否则 `null` |
| `fraction.realizedPnl` | string \| null | 已入账：`cashAmount − cost`；否则 `null` |
| `lots[]` | array | 拆股时点剩余股数 > 0 的批次，FIFO 顺序（含调整后为 0 股的） |
| `lots[].tradeId` / `type` / `tradedAt` / `tradedAtLocal` / `tradeDate` | | 批次来源（同 FEAT-054 `lot-choices`） |
| `lots[].sharesBefore` / `costBefore` | number / string | 拆股时点该批次的剩余股数 / 剩余成本 |
| `lots[].sharesAfter` / `costAfter` | number / string | 调整后剩余股数 / 剩余成本（来源批次已减去零股成本）；`sharesAfter` 为 0 时 `costAfter` 为 `"0.00"` |
| `lots[].costPerShareAfter` | string \| null | `costAfter ÷ sharesAfter`，HALF_UP 4 位；`sharesAfter` 为 0 → `null` |
| `lots[].fractionSource` | boolean | 是否零股来源批次（最早一批且 f > 0） |

FEAT-062 将在此对象增加 `options[]`。

---

## Endpoints

### `POST /api/stock-splits/preview`（试算，不保存）

请求体：见「请求字段」（`note` 忽略）。检查与保存完全相同（第 1–7 步，见下），失败时返回相同的错误；成功不写任何数据。

响应 `200 OK`：拆股明细对象，外加 `symbol`：

```json
{
  "symbol": "ZEXA",
  "kind": "REVERSE_SPLIT",
  "ratioOld": 8,
  "ratioNew": 1,
  "ratioLabel": "合股 8 : 1",
  "effectiveDate": "2026-12-07",
  "effectiveAt": "2026-12-07T14:30:00Z",
  "effectiveAtLocal": "2026-12-07T09:30:00",
  "sharesBefore": 124,
  "sharesAfter": 15,
  "costBefore": "1172.00",
  "costAfter": "1132.87",
  "averageCostAfter": "75.5247",
  "fraction": { "fractionalShares": "0.5000", "cost": "39.13", "sourceLot": { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01" }, "status": null, "cashTradeId": null, "cashAmount": null, "receivedDate": null, "realizedPnl": null },
  "lots": [ "（同上例两项）" ]
}
```

验收 4（`1 : 2`）：`kind` `"SPLIT"`、`ratioLabel` `"拆股 1 : 2"`、`sharesAfter` 248、`costAfter` `"1172.00"`、`averageCostAfter` `"4.7258"`、`fraction` `null`；`lots`：#1 90 → 180、`"900.00"`；#2 34 → 68、`"272.00"`。

### `POST /api/stock-splits`（保存）

请求体：见「请求字段」。

检查顺序（任一失败整笔拒绝，什么都不写）：
1. 字段 → 400 `VALIDATION_ERROR` / `BAD_REQUEST`（含 R5）；然后 R1、R2 → 400 `VALIDATION_ERROR`（field `effectiveDate`）
2. **R4** 同账户同标的同一生效日已有拆股 → 422 `STOCK_SPLIT_DUPLICATE`：`ZEXA 在 2026-12-07 已有拆股 / 合股记录`
3. **R7** 同账户同标的已有生效日更晚的拆股 → 422 `STOCK_SPLIT_LOCKED`（文案同 R7，指那条更晚的拆股）
4. **R3** H = 0 → 422 `STOCK_SPLIT_NO_SHARES`：`该账户在 2026-12-07 09:30 没有 ZEXA 持股`
5. N > 10,000,000 → 422 `STOCK_SPLIT_SHARES_TOO_LARGE`：`调整后 ZEXA 为 12,400,000 股，超过上限 10,000,000 股`
6. **R6** 拆股时点该账户该标的有未平期权持仓（含已过到期日未处理的；09:30 整及之前的平仓 / 作废已计入）→ 422 `STOCK_SPLIT_OPEN_OPTIONS`：`ZEXA 在 2026-12-07 09:30 有未平的期权持仓（2026-12-18 10C 空头 1 张），暂不支持带期权的拆股 / 合股`
7. 之后的股票记录按调整后批次重放（规则 10）：持股（Q15）→ 所扣批次（FEAT-054）→ 覆盖 E3（FEAT-039），第一处不成立就拒绝，沿用原 code，`<动作>` 为 `记录合股（8 : 1）` / `记录拆股（1 : 2）`：
   - `SHARES_INSUFFICIENT`：`记录合股（8 : 1）后 2026-12-08 10:00 的卖出 ZEXA 100 股将超过当时持股 15 股`
   - `STOCK_LOTS_INVALID`：`记录合股（8 : 1）后，2026-12-08 10:00 卖出 ZEXA 20 股 选中的批次 转入 2026-10-01 当时只剩 11 股`
   - `COVERAGE_INSUFFICIENT`：`记录合股（8 : 1）后 2026-12-08 10:00 起 ZEXA 不足以覆盖卖出的 call：需要 100 股，持有 15 股`
   现金不受影响，不检查。

成功 `201 Created`：`SPLIT` 股票记录的表示（见「股票记录表示的变化」），验收 2（新记录 = 股票记录 #4）：

```json
{
  "accountId": 2,
  "accountName": "账户2",
  "id": 4,
  "type": "SPLIT",
  "symbol": "ZEXA",
  "shares": null,
  "fractionalShares": null,
  "amount": null,
  "cashChange": "0.00",
  "pricePerShare": null,
  "tradedAt": "2026-12-07T14:30:00Z",
  "tradedAtLocal": "2026-12-07T09:30:00",
  "tradeDate": "2026-12-07",
  "note": null,
  "ledgerEntryId": null,
  "createdAt": "2026-12-08T15:00:00Z",
  "hasAuditLog": false,
  "soldCost": null,
  "realizedPnl": null,
  "lotMode": null,
  "soldLots": null,
  "assignmentTradeId": null,
  "exerciseTradeId": null,
  "splitTradeId": null,
  "editable": false,
  "deletable": false,
  "split": { "（拆股明细对象，同上；fraction.status 为 \"PENDING\"）": "…" }
}
```

之后：`GET /api/stock-positions` ZEXA `shares` 15、`totalCost` `"1132.87"`、`averageCost` `"75.5247"`、`pendingFractionalShares` `"0.5000"`；现金汇总 `4848.00 / 0.00 / 4848.00` 不变；已平仓、盈亏汇总不变；T1、T2、S1 的股票记录表示不变。不写审计。

### `GET /api/stock-splits/{id}`

响应 `200 OK`：`SPLIT` 股票记录的表示（同 `GET /api/stock-trades/{id}`）。不存在、属于其它账户、或该 id 不是 `SPLIT` → 404 `NOT_FOUND`（`Stock split 99 not found`）；`id` 不是整数 → 400 `BAD_REQUEST`。

### `PUT /api/stock-splits/{id}`（只改备注，规则 11）

```json
{ "note": "券商通知 12-07 生效" }
```
- `note` 整体替换（不传 = 清空），规则同新增。
- 带了 `symbol` / `effectiveDate` / `ratioOld` / `ratioNew` 且与原记录不同 → 422 `STOCK_SPLIT_NOT_EDITABLE`：`拆股 / 合股只能修改备注，其它录错请删除后重新录入`；相同则忽略。
- 备注相同（空白 = 无备注）→ 422 `NO_CHANGES`（`没有修改`）。
- 成功 `200 OK`：`SPLIT` 股票记录的表示（`hasAuditLog` `true`）；写一条审计（`UPDATE`）。

检查顺序：请求体 400 → 404 → `STOCK_SPLIT_NOT_EDITABLE` → `NO_CHANGES`。

### `DELETE /api/stock-splits/{id}`（规则 12，Q322）

检查顺序：
1. 404（同 `GET`）
2. **R8** 不是该账户该标的最近一次拆股，或拆股时点之后该标的有其它股票记录（**不含**本拆股自己的 `FRACTION_CASH`）→ 422 `STOCK_SPLIT_NOT_DELETABLE`：`只能删除 ZEXA 最近一次拆股 / 合股，且之后没有 ZEXA 股票记录（2026-12-08 10:00 卖出 5 股）`（括号内为时间最早的那一条；不是最近一次时为更晚的那条拆股，如 `（2026-12-10 拆股 1 : 2）`）
3. **R9** 零股已入账 → 422 `STOCK_SPLIT_FRACTION_SETTLED`：`请先删除 ZEXA 的零股入账（2026-12-08 46.00）`

成功 `204 No Content`：拆股记录与待入账零股一并删除，批次恢复（重放即恢复，数字回到拆股前）；写一条审计（`DELETE`）。不影响现金。

### `POST /api/stock-splits/{id}/fraction-cash`（零股入账，规则 6）

```json
{ "amount": "46.00", "receivedDate": "2026-12-10", "note": null }
```

| 字段 | 规则（400 `VALIDATION_ERROR`） |
|------|------|
| `amount` | 必填，≥ 0.00（0.00 允许，零股成本全记亏损），最多 2 位小数，≤ `9999999999999.99`：`金额不能为空`、`金额不能为负数`、`金额最多 2 位小数`、`金额过大`。不是数字 → 400 `BAD_REQUEST` |
| `receivedDate` | 必填，美东日期：`到账日期不能为空`；格式不对 → 400 `BAD_REQUEST`。**R10** 早于生效日：`零股到账日期不能早于生效日（2026-12-07）`；晚于今天：`到账日期不能晚于今天`（今天本身允许，即使当前时间早于 16:00） |
| `note` | 可选，最多 500 字符 |

检查顺序：请求体 400 → 404（同 `GET`）→ R10 / 不晚于今天 400 → 没有零股（f = 0）→ 422 `STOCK_SPLIT_NO_FRACTION`：`该拆股 / 合股没有零股` → **R11** 已入账 → 422 `STOCK_SPLIT_FRACTION_ALREADY_SETTLED`：`该零股已经入账`。现金只增加，不检查。

成功 `201 Created`：`FRACTION_CASH` 股票记录的表示。验收 3（时钟 2026-12-11；新记录 = 股票记录 #5，流水 #4）：

```json
{
  "accountId": 2,
  "accountName": "账户2",
  "id": 5,
  "type": "FRACTION_CASH",
  "symbol": "ZEXA",
  "shares": null,
  "fractionalShares": "0.5000",
  "amount": "46.00",
  "cashChange": "46.00",
  "pricePerShare": "92.0000",
  "tradedAt": "2026-12-10T21:00:00Z",
  "tradedAtLocal": "2026-12-10T16:00:00",
  "tradeDate": "2026-12-10",
  "note": null,
  "ledgerEntryId": 4,
  "createdAt": "2026-12-11T15:00:00Z",
  "hasAuditLog": false,
  "soldCost": "39.13",
  "realizedPnl": "6.87",
  "lotMode": null,
  "soldLots": null,
  "assignmentTradeId": null,
  "exerciseTradeId": null,
  "splitTradeId": 4,
  "editable": false,
  "deletable": false,
  "split": null
}
```

之后：现金汇总 `4894.00`；`GET /api/stock-positions` ZEXA 没有待入账零股（`pendingFractionalShares` `null`）；拆股记录 #4 的 `split.fraction` 为 `status` `"SETTLED"`、`cashTradeId` 5、`cashAmount` `"46.00"`、`receivedDate` `"2026-12-10"`、`realizedPnl` `"6.87"`；已平仓多一行、2026-12 股票已实现 +6.87。不写审计。

### `PUT /api/stock-splits/{id}/fraction-cash`（修改入账）

请求体同新增（整体替换，`note` 不传 = 清空）。检查顺序：请求体 400 → 404 → 未入账 → 422 `STOCK_SPLIT_FRACTION_NOT_SETTLED`：`该零股还没有入账` → R10 / 不晚于今天 400 → 内容相同 → 422 `NO_CHANGES` → 现金重放（Q19，金额改小或日期改动后某个时点总现金 / 可用现金为负）→ 422 `CASH_INSUFFICIENT`：`可用现金不足：修改后 2026-12-10 16:00 时可用现金将变为 −6.00`。

成功 `200 OK`：修改后的 `FRACTION_CASH` 表示（`id`、流水 id 不变，`hasAuditLog` `true`），写一条审计（`UPDATE`）。验收 3：改为 `"40.00"` → `realizedPnl` `"0.87"`，现金 `4888.00`，审计 `changes` 有 `金额：46.00 → 40.00`。

### `DELETE /api/stock-splits/{id}/fraction-cash`（删除入账）

检查顺序：404 → 未入账 → 422 `STOCK_SPLIT_FRACTION_NOT_SETTLED` → 现金重放 → 422 `CASH_INSUFFICIENT`（`删除后…` 文案）。成功 `204 No Content`：`FRACTION_CASH` 记录与流水删除，零股回到待入账；写一条审计（`DELETE`，`objectId` = 被删的 `FRACTION_CASH` id）。之后可重新入账（新 id）。

---

## 对已有接口的影响

### 股票记录表示的变化（`/api/stock-trades/**`，含列表 `ALL`）

| 字段 | `SPLIT` | `FRACTION_CASH` | 其它类型 |
|------|---------|-----------------|---------|
| `type` | `"SPLIT"` | `"FRACTION_CASH"` | 不变 |
| `shares` | `null` | `null` | 不变（整数） |
| `fractionalShares`（新） | `null` | 零股股数，4 位字符串 | `null` |
| `amount` | `null` | 到账金额（可为 `"0.00"`） | 不变 |
| `cashChange` | `"0.00"` | `+amount` | 不变 |
| `pricePerShare` | `null` | `amount ÷ f`（精确分数），HALF_UP 4 位 | 不变 |
| `tradedAt` / `tradedAtLocal` | 拆股时点（生效日 09:30） | 到账日 16:00 | 不变 |
| `tradeDate` | 生效日 | 到账日期 | 不变（仅转入） |
| `ledgerEntryId` | `null` | 流水 id | 不变 |
| `soldCost` / `realizedPnl` | `null` | 零股成本 / 已实现 | 不变 |
| `soldLots` / `lotMode` | `null` | `null`（来源批次见拆股的 `split.fraction.sourceLot`） | 不变 |
| `splitTradeId`（新） | `null` | 所属拆股记录 id | `null` |
| `split`（新） | 拆股明细对象（当前状态，含 `fraction.status`） | `null` | `null` |
| `editable` / `deletable` | `false`（通用 `PUT` / `DELETE` 不接受；改备注 / 删除用 `/api/stock-splits/{id}`） | `false`（用 `/api/stock-splits/{splitTradeId}/fraction-cash`） | 不变 |
| `hasAuditLog` | 改过备注 | 修改过 | 不变 |

- 列表排序：`tradedAt` 倒序；同一时间 `SPLIT` 在其它记录**之上**（重放中它排在最后），其余仍按 `id` 倒序。
- `type` 筛选新增 `SPLIT`、`FRACTION_CASH`；不认识的值 → 400 `BAD_REQUEST`：`类型只能是 BUY、SELL、TRANSFER_IN、ASSIGN_BUY、ASSIGN_SELL、EXERCISE_BUY、EXERCISE_SELL、SPLIT、FRACTION_CASH`。日期筛选：`SPLIT` 按生效日，`FRACTION_CASH` 按到账日期。
- `POST /api/stock-trades` 带 `type: "SPLIT"` → 400 `VALIDATION_ERROR`，field `type`，`拆股 / 合股请在持仓页记录`；`"FRACTION_CASH"` → `零股现金请在持仓页入账`。
- `PUT` / `DELETE /api/stock-trades/{id}` 对这两种类型 → 422 `STOCK_TRADE_FROM_SPLIT`：`该记录是拆股 / 合股或零股入账，请在持仓页或股票交易列表的对应操作中修改或删除`（判断位置同 `STOCK_TRADE_FROM_ASSIGNMENT`）。
- `GET /api/stock-trades/{id}/lot-choices` 对这两种类型 → 原 422 `BUSINESS_RULE_VIOLATION`（`只有股票卖出可以修改所选批次`）。`selectedLots` 引用它们 → 原 `STOCK_LOTS_INVALID` a（不是股票批次）。

### `POST` / `PUT` / `DELETE /api/stock-trades…`：R7 锁定

- `POST`：字段 400 之后、持股之前：本笔 `tradedAt ≤` 该标的最近一次拆股的 `effectiveAt` → 422 `STOCK_SPLIT_LOCKED`：`ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 股票记录；如需更正，请先删除该记录`
- `PUT`：404 → 按原类型必填 / 时间 400 → 标的或类型不同 → **R7（原时间或新时间在范围内）** → 没有修改 → …
- `DELETE`：404 → `STOCK_TRADE_FROM_*` → **R7** → …
- 验收 8：补录 12-01 10:00 买入、补录 12-07 09:30 卖出、改 S1 股数、删 T2 都 → R7；录 12-07 10:00 卖出 15 股 → 201，FIFO 扣 #1 11 股（`"860.87"`）、#2 4 股（`"272.00"`）；改为 16 股 → 422 `SHARES_INSUFFICIENT`（`持股不足：2026-12-07 10:00 卖出 ZEXA 16 股，当时持有 15 股`）。

### 期权写接口：R6 / R7

- 任何期权写操作（`POST /api/option-trades`、`/closes`、`/expirations`、`/expirations/batch`、`/assignments`、`/exercises`、`/expiration-adjustments`，`PUT` / `DELETE /api/option-trades/{id}`）在本合约的重放检查（持仓 / 批次 / 成本）之后、股票覆盖（FEAT-039 E1 / E3）与现金检查之前（实现阶段修订：在覆盖检查之前，所以"把 09:30 的 BTC 改到 09:31"先报 R6 而不是 `COVERAGE_INSUFFICIENT`），按操作后的期权记录对该账户该标的的每条拆股检查：操作后拆股时点仍有未平期权持仓 → 422 `STOCK_SPLIT_OPEN_OPTIONS`：`ZEXA 在 2026-12-07 有合股（8 : 1）记录，<补录|修改|删除>后 2026-12-07 09:30 将有未平的期权持仓（2026-12-18 10C 空头 1 张），暂不支持带期权的拆股 / 合股`。例：补录拆股前的开仓、把 09:30 的 BTC 改到 09:31、删除拆股前的平仓。
- 被指派 / 行权：生成的股票记录时间（所填日期 16:00）≤ 拆股时点 → 422 `STOCK_SPLIT_LOCKED`（R7 文案）；删除这样的 `ASG` / `EXR` 同样 R7。R7 在取得账户锁之后、合约 / 持仓检查之前（字段 400 仍最先）；删除时在 404 之后、其它检查之前。
- FEAT-062 上线后 R6 部分由 FEAT-062 替换。

### `GET /api/stock-positions`（含 `ALL`）

行新增字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `pendingFractionalShares` | string \| null | 待入账零股股数之和，4 位（页面 `+ 零股 0.5000 待入账`）；没有 → `null` |
| `pendingFractions[]` | array | 每个待入账零股一项，按生效日升序；没有 → `[]`。字段：`splitTradeId`（拆股记录 id，入账接口路径用）、`effectiveDate`、`ratioOld`、`ratioNew`、`ratioLabel`、`fractionalShares`、`cost`、`sourceLot`（`tradeId`、`type`、`tradedAt`、`tradedAtLocal`、`tradeDate`） |

`lots[]` 新增 `splitAdjustments[]`：该批次经历的调整，按生效日升序；没有 → `[]`。每项：`splitTradeId`、`effectiveDate`、`ratioOld`、`ratioNew`、`ratioLabel`、`sharesBefore`、`sharesAfter`、`costBefore`、`costAfter`（页面标签 `合股 8 : 1`，悬停 `2026-12-07：90 股 → 11 股`）。`originalShares` / `originalCost` 仍为来源记录的原值，`remainingShares` / `remainingCost` / `costPerShare` 为调整后再扣除之后出库的值。

**持股为 0 但有待入账零股的标的也返回一行**：`shares` 0、`totalCost` `"0.00"`、`averageCost` `null`、`lotCount` 0、`lots` `[]`、`coveredShares` 0、`availableShares` 0；FEAT-017 字段：有报价时 `marketValue` `"0.00"`、`unrealizedPnl` `"0.00"`、`unrealizedPnlPercent` `null`，无报价同原规则。`positionCount` 只数持股 > 0 的标的（与首页 `stockPositions.positionCount` 一致），所以可能小于 `positions` 长度。持股为 0 的行不计入 `unrealized-summary`、`greeks-summary`、`underlying-summary`（不形成组）。

验收 10 / 2 的 ZEXA 行（现价 90.00；`…` 为省略的已有字段）：

```json
{
  "accountId": 2, "accountName": "账户2",
  "symbol": "ZEXA", "shares": 15, "coveredShares": 0, "availableShares": 15,
  "totalCost": "1132.87", "averageCost": "75.5247",
  "marketValue": "1350.00", "unrealizedPnl": "217.13", "unrealizedPnlPercent": "19.17",
  "unrealizedStatus": "OK", "unrealizedLabel": null,
  "pendingFractionalShares": "0.5000",
  "pendingFractions": [
    {
      "splitTradeId": 4, "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1",
      "fractionalShares": "0.5000", "cost": "39.13",
      "sourceLot": { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01" }
    }
  ],
  "lotCount": 2,
  "lots": [
    {
      "tradeId": 1, "type": "TRANSFER_IN",
      "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01",
      "originalShares": 100, "remainingShares": 11, "originalCost": "1000.00", "remainingCost": "860.87",
      "costPerShare": "78.2609", "note": null,
      "marketValue": "990.00", "unrealizedPnl": "129.13", "unrealizedPnlPercent": "15.00",
      "unrealizedStatus": "OK", "unrealizedLabel": null,
      "splitAdjustments": [
        { "splitTradeId": 4, "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1",
          "sharesBefore": 90, "sharesAfter": 11, "costBefore": "900.00", "costAfter": "860.87" }
      ]
    },
    {
      "tradeId": 2, "type": "BUY",
      "tradedAt": "2026-11-10T15:00:00Z", "tradedAtLocal": "2026-11-10T10:00:00", "tradeDate": null,
      "originalShares": 34, "remainingShares": 4, "originalCost": "272.00", "remainingCost": "272.00",
      "costPerShare": "68.0000", "note": null,
      "marketValue": "360.00", "unrealizedPnl": "88.00", "unrealizedPnlPercent": "32.35",
      "unrealizedStatus": "OK", "unrealizedLabel": null,
      "splitAdjustments": [
        { "splitTradeId": 4, "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1",
          "sharesBefore": 34, "sharesAfter": 4, "costBefore": "272.00", "costAfter": "272.00" }
      ]
    }
  ]
}
```

验收 5（账户 3）：ZEXA 行 `shares` 0、`totalCost` `"0.00"`、`averageCost` `null`、`lots` `[]`、`pendingFractionalShares` `"0.6250"`、`pendingFractions[0].cost` `"50.00"`；`positionCount` 0。入账 `4.00` 后该行消失。

### `GET /api/stock-trades/lot-choices`、`/{id}/lot-choices`（FEAT-054）

字段不变；出库时点在拆股之后时，`remainingShares` / `remainingCost` / `costPerShare` 为调整后的值（验收 8：12-07 10:00 → #1 11 股 `"860.87"`、#2 4 股 `"272.00"`）。

### `GET /api/closed-trades`（含 `ALL`）

- 每条 `FRACTION_CASH` 一行：`type` `"STOCK"`、`id` = 股票记录 id、`action` `"FRACTION_CASH"`、`tradedAt` = 到账日 16:00、`shares` `null`、`fractionalShares`（新）零股 4 位、`openingNetTotal` = −零股成本（可为 `"0.00"`）、`costPerShare` = 零股成本 ÷ f（4 位）、`closeNetAmount` = 到账金额、`pricePerShare` = 金额 ÷ f（4 位）、`realizedPnl`、`soldLots` `null`、`splitTradeId`（新）= 拆股记录 id、`hasAuditLog` = 该入账记录的标记；其它行 `fractionalShares` / `splitTradeId` 为 `null`。
- `type=STOCK` 包含它；`action` 筛选仍只接受期权方向（传了则股票行不出现），不接受 `FRACTION_CASH`。日期按到账日期。
- 拆股记录本身不进已平仓。

验收 3 行：
```json
{
  "type": "STOCK", "id": 5, "tradedAt": "2026-12-10T21:00:00Z", "tradedAtLocal": "2026-12-10T16:00:00",
  "symbol": "ZEXA", "expirationDate": null, "strike": null, "optionType": null, "contractLabel": null,
  "action": "FRACTION_CASH", "closedDirection": null, "contracts": null, "multiplier": null,
  "shares": null, "fractionalShares": "0.5000",
  "openingNetTotal": "-39.13", "openingNetPerContract": null, "costPerShare": "78.2600",
  "closeNetAmount": "46.00", "closeNetPerContract": null, "pricePerShare": "92.0000",
  "realizedPnl": "6.87", "note": null, "coveredLots": null, "soldLots": null,
  "lotMode": null, "assignmentTradeId": null, "exerciseTradeId": null, "exercise": null,
  "splitTradeId": 4, "hasAuditLog": false
}
```

### `GET /api/pnl-summary`、`GET /api/dashboard`、`underlying-summary`、`statistics`

`FRACTION_CASH` 与股票卖出相同：计入 `stock` 笔数（1 笔）与已实现，归属到账日期所在美东日期 / 月份；`statistics` 图 A / C / D / E 照常计入（D 胜负按 `realizedPnl` 计）。验收 5：已实现 −46.00。拆股本身不计笔数。

### `GET /api/cash/ledger`、`GET /api/cash/summary`

`sourceType` 新取值 **`STOCK_FRACTION_CASH`**：`occurredAt` = 到账日 16:00、`amount` = 到账金额（`"0.00"` 也写一条）、`frozenChange` `"0.00"`、`description` = `零股现金 0.5000 股 ZEXA（合股 8 : 1）`、`remark` = 备注、`sourceId` = `FRACTION_CASH` 股票记录 id、`hasAuditLog` 恒为 `false`（到持仓页 / 股票交易列表修改）。修改 → 流水原地更新；删除 → 流水删除。拆股不写流水。到账日期为今天而当前时间早于 16:00 时，这条流水的时间在当前时间之后，现金汇总照常包含它。

### 审计（`GET /api/audit-log`）

`objectType` 仍为 `STOCK_TRADE`，`objectId` = 拆股记录 id 或 `FRACTION_CASH` 记录 id。`sideEffects` 恒为 `[]`。

- 拆股（`UPDATE` 改备注 / `DELETE`）：`summary` `合股 ZEXA 8 : 1（生效日 2026-12-07）`；`before` / `after`：`{ "id", "type": "SPLIT", "symbol", "effectiveDate", "effectiveAt", "effectiveAtLocal", "ratioOld", "ratioNew", "sharesBefore", "sharesAfter", "fractionalShares", "fractionCost", "note" }`（无零股时后两项 `null`）；`changes` 只有 `note`（`备注`）。
- 零股入账（`UPDATE` / `DELETE`）：`summary` `零股现金 ZEXA 0.5000 股（合股 8 : 1）`；`before` / `after`：`{ "id", "type": "FRACTION_CASH", "symbol", "splitTradeId", "fractionalShares", "amount", "receivedDate", "tradedAt", "tradedAtLocal", "cost", "realizedPnl", "cashChange", "note" }`；`changes`：`amount`（`金额`，如 `46.00 → 40.00`）、`receivedDate`（`到账日期`，`YYYY-MM-DD`）、`note`（`备注`）。

---

## 错误码（新增）

| code | HTTP | 需求 | 何时 / `message` |
|------|------|------|------|
| `VALIDATION_ERROR` | 400 | R1、R2、R5、R10 | 见「请求字段」与入账字段 |
| `STOCK_SPLIT_DUPLICATE` | 422 | R4 | `ZEXA 在 2026-12-07 已有拆股 / 合股记录` |
| `STOCK_SPLIT_NO_SHARES` | 422 | R3 | `该账户在 2026-12-07 09:30 没有 ZEXA 持股` |
| `STOCK_SPLIT_SHARES_TOO_LARGE` | 422 | 规则 3 | `调整后 ZEXA 为 12,400,000 股，超过上限 10,000,000 股` |
| `STOCK_SPLIT_OPEN_OPTIONS` | 422 | R6 | 保存 / 试算：`ZEXA 在 2026-12-07 09:30 有未平的期权持仓（2026-12-18 10C 空头 1 张），暂不支持带期权的拆股 / 合股`；期权写操作见上 |
| `STOCK_SPLIT_LOCKED` | 422 | R7 | `ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 股票记录；如需更正，请先删除该记录` |
| `STOCK_SPLIT_NOT_DELETABLE` | 422 | R8 | `只能删除 ZEXA 最近一次拆股 / 合股，且之后没有 ZEXA 股票记录（2026-12-08 10:00 卖出 5 股）` |
| `STOCK_SPLIT_FRACTION_SETTLED` | 422 | R9 | `请先删除 ZEXA 的零股入账（2026-12-08 46.00）` |
| `STOCK_SPLIT_FRACTION_ALREADY_SETTLED` | 422 | R11 | `该零股已经入账` |
| `STOCK_SPLIT_FRACTION_NOT_SETTLED` | 422 | — | `该零股还没有入账`（修改 / 删除入账时） |
| `STOCK_SPLIT_NO_FRACTION` | 422 | — | `该拆股 / 合股没有零股` |
| `STOCK_SPLIT_NOT_EDITABLE` | 422 | 规则 11 | `拆股 / 合股只能修改备注，其它录错请删除后重新录入` |
| `STOCK_TRADE_FROM_SPLIT` | 422 | — | 通用 `PUT` / `DELETE /api/stock-trades/{id}` 对 `SPLIT` / `FRACTION_CASH` |

沿用：`NOT_FOUND`（`Stock split 99 not found`）、`NO_CHANGES`、`SHARES_INSUFFICIENT` / `STOCK_LOTS_INVALID` / `COVERAGE_INSUFFICIENT`（第 7 步，`记录合股（8 : 1）后…` 文案）、`CASH_INSUFFICIENT`（入账修改 / 删除）、`ALL_ACCOUNTS_READ_ONLY` / `ALL_ACCOUNTS_NOT_SUPPORTED`。所有 422 的 `details` 为 `[]`。

示例（验收 7，R4）：
```json
{
  "code": "STOCK_SPLIT_DUPLICATE",
  "message": "ZEXA 在 2026-12-07 已有拆股 / 合股记录",
  "status": 422,
  "path": "/api/stock-splits",
  "timestamp": "2026-12-08T15:00:00Z",
  "details": []
}
```

示例（验收 7，R1，`effectiveDate: "2026-12-09"`）：
```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "status": 400,
  "path": "/api/stock-splits",
  "timestamp": "2026-12-08T15:00:00Z",
  "details": [ { "field": "effectiveDate", "message": "生效日不能晚于今天（2026-12-08）" } ]
}
```

---

## 迁移（实现阶段可调整细节，不影响 API）

- **`V22__stock_split.sql`**（实现阶段修订：不建新表，拆股信息存在 `stock_trade` 新列；只新增列 / 放宽约束，不改已有行）：
  - 新列 `ratio_old INTEGER`、`ratio_new INTEGER`（`SPLIT` 必填、1–1000、不相等；其它类型必须为 null，约束 `ck_stock_trade_split_ratio`）、`split_trade_id BIGINT`（`FRACTION_CASH` 必填、指向拆股记录；其它类型必须为 null，约束 `ck_stock_trade_split_ref`；外键 `fk_stock_trade_split` → `stock_trade(id)` `ON DELETE CASCADE`；唯一 `uq_stock_trade_split`，即一条拆股最多一条入账）。
  - `ck_stock_trade_type` 加 `SPLIT`、`FRACTION_CASH`；`ck_stock_trade_shares`：这两种类型 `shares = 0`，其它 1–10,000,000；`ck_stock_trade_amount`：`SPLIT` = 0、`FRACTION_CASH` ≥ 0、其它 > 0。
  - 拆股记录 `traded_at` = 生效日美东 09:30；零股入账 `traded_at` = 到账日美东 16:00，另有 `cash_ledger_entry`（`source_type` `STOCK_FRACTION_CASH`，该列原本无约束）。H / N / f、批次分配、零股成本在读取时按重放算出（拆股时点之前已锁定，结果稳定）。
- 已有数据不变；Q60：有待执行迁移时先备份。测试用失败迁移 `V22__simulated_failure.sql` 改名为 `V23__simulated_failure.sql`。

---

## 已确认的做法（主会话确认，2026-12-08）

1. **非最早批次调整后为 0 股时，它的成本去哪**：规则 4 说"成本不变""新股数为 0 的批次即扣完"，但没说成本去向；直接丢掉会违反规则 7（整股总成本 = 调整前总成本 − 零股成本）。契约暂定：并入最早一批（在计算零股成本之前）。例：T1 90 股 900.00、T2 3 股 30.00，8 : 1 → T2 0 股，30.00 并入 T1 后再分零股成本。
2. **只有待入账零股的标的**：契约让它在股票持仓中保留一行（验收 5 要显示"0 股 + 零股"），但 `positionCount` / 首页股票持仓个数只数持股 > 0 的标的，汇总接口不计入。
3. **补录更早的拆股**：契约要求新拆股的生效日晚于该标的最近一次拆股（否则 R7），与规则 10 / 12 的"只能动最近一次"一致。
4. **零股入账日期为今天、当前时间早于 16:00**：按需求（验收 5）允许，流水时间在当前时间之后。被指派 / 行权要求 16:00 不晚于当前时间，这里不同。
5. **零股现金不受 R7 锁定**（它不改变持股和批次），即使到账日早于之后另一条拆股的时点。
6. **期权写操作的 R6 文案**：需求只给了保存拆股时的 R6，契约为补录 / 修改 / 删除期权补了 `…<补录|修改|删除>后 2026-12-07 09:30 将有未平的期权持仓（…）…` 文案。
