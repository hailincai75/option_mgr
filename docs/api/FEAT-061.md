# FEAT-061 被指派 / 行权时权利金不转入股票成本

口径：需求 [FEAT-061](../requirements/FEAT-061-premium-not-in-stock-cost.md) 规则 1–8，Q328–Q332（全部 A）。取代 Q8、Q111 中"权利金并入股票、期权记 0.00"的部分；Q74、Q96、Q99、Q76 / Q81、Q97 / Q100 / Q114、Q69 / Q87 不变。

示例中 ZEXA 为虚构代码，账户、id、金额都是虚构的（需求验收场景 P / C / LC / LP，每个场景一个新账户，multiplier 100，费用除注明外为 0.00）。

**没有新端点、新字段、新错误码。** 变化只在几个已有字段的取值上，以及一次数据迁移 V24。

---

## 兼容性一览（行为变化）

| 接口 / 字段 | FEAT-061 前 | FEAT-061 起 |
|------|------|------|
| `ASG` / `EXR` 期权记录的 `realizedPnl`（期权交易表示、`GET /api/closed-trades` 期权行、`record_option_assignment` / `record_option_exercise` 的返回） | 恒为 `"0.00"` | = 被覆盖批次开仓净额之和（按现金方向带符号：空头 +，多头 −）。与平仓相同：`realizedPnl = openingNetTotal + closeNetAmount`（`closeNetAmount` 为 `"0.00"`），不再是例外 |
| put 被指派 `assignment.stockCost`、`ASSIGN_BUY.amount` | 买股金额 − 权利金 + 指派费 | **买股金额 + 指派费** |
| call 行权 `exercise.stockCost`、`EXERCISE_BUY.amount` | 买股金额 + 权利金 + 行权费 | **买股金额 + 行权费** |
| call 被指派 `assignment.proceeds`、`ASSIGN_SELL.amount` | 行权金额 + 权利金 − 指派费 | **行权金额 − 指派费** |
| put 行权 `exercise.proceeds`、`EXERCISE_SELL.amount` | 行权金额 − 权利金 − 行权费 | **行权金额 − 行权费** |
| `stockCostPerShare`、`stockRealizedPnl`，以及之后卖出这些股票的 `soldCost` / `realizedPnl` | 按旧成本 / 实收 | 按新成本 / 实收（读取时计算） |
| `GET /api/pnl-summary`、`GET /api/dashboard`、`GET /api/positions/underlying-summary`、全部账户视图 | `ASG` / `EXR` 计 1 笔 0.00 | 计 1 笔，金额 = 期权盈亏；股票部分随新成本变化。总盈亏不变，只是确认时点和期权 / 股票的归类变了 |
| `GET /api/statistics` 图 D `winLoss` | 指派 / 行权期权行不计入（`excluded` `ASSIGNMENT` / `EXERCISE`） | **计入**，按期权行盈亏正负判胜负（Q330）；`excludedCount` 恒为 `0`、`excluded` 恒为 `[]`（字段保留） |
| `GET /api/stock-positions` 批次成本、`costPerShare`（FEAT-059）、未实现盈亏 | 旧成本 | 新成本 |
| `STOCK_COST_NOT_POSITIVE`（FEAT-013） | 可能返回 | **不再返回**（买股金额 + 费用恒 > 0）；code 保留 |
| `ASSIGNMENT_PROCEEDS_NOT_POSITIVE`、`EXERCISE_PROCEEDS_NOT_POSITIVE` | 费用或开仓净额导致实收 ≤ 0 | 只在费用 ≥ 行权金额时出现；修改开仓净额不再触发；文案见「错误码」 |
| 审计 `sideEffects` 的 `field` `stockCost` / `proceeds` | 修改 / 删除被覆盖的开仓批次时出现 | 不再因修改开仓批次出现；`frozenChange`、`soldCost` 的连带变化照旧 |

不变：
- 现金流水（`cashChange`）和冻结（`frozenChange`）；
- 股数、FIFO / 所选批次（FEAT-051 / 054）；
- `assignment` / `exercise` 对象的字段集合，以及 `premium`、`purchaseAmount`、`saleAmount`、`soldCost`、`soldLots` 的含义；
- 笔数（Q97 / Q100 / Q114）；
- 股票转入、普通买卖、作废、平仓；
- 净权利金统计（图 B，Q280）。

---

## 计算口径（规则 1–2）

记号：
- `lots` = 被指派 / 被行权覆盖的开仓批次（整笔批次，Q21）；
- `Σnet` = 这些批次的 `originalNetAmount` 之和，按现金方向带符号（空头 +，多头 −），scale 2。

| 情况 | 期权 `realizedPnl` | 股票一侧（存 `stock_trade.amount`） | `cashChange`（不变） |
|------|------|------|------|
| put 被指派（FEAT-013） | `Σnet`（> 0） | `stockCost` = `purchaseAmount + assignmentFee`；`purchaseAmount` = 行权价 × 股数，CEILING 到分（Q96） | −(`purchaseAmount + fee`) |
| call 被指派（FEAT-041） | `Σnet`（> 0） | `proceeds` = `saleAmount − assignmentFee`；`saleAmount` = 行权价 × 股数，DOWN 到分（Q99）；必须 > 0 | +(`saleAmount − fee`) |
| call 行权（FEAT-014） | `Σnet`（< 0，即 −`premium`） | `stockCost` = `purchaseAmount + exerciseFee` | −(`purchaseAmount + fee`) |
| put 行权（FEAT-014） | `Σnet`（< 0） | `proceeds` = `saleAmount − exerciseFee`；必须 > 0 | +(`saleAmount − fee`) |

- `premium` 字段不变：FEAT-013 / 041 为 `Σnet`，FEAT-014 为 `−Σnet`（正数）。所以期权 `realizedPnl`：被指派为 `premium`，行权为 `−premium`。
- `stockCostPerShare` = `stockCost ÷ shares`，HALF_UP 4 位（Q88）。
- `stockRealizedPnl` = `proceeds − soldCost`。
- 期权盈亏归属被指派 / 行权日期 16:00（美东，Q76 / Q81），与 `tradedAt` 相同。
- **股票一侧只取决于这条被指派 / 行权记录本身**（行权价、股数、费用）。`ASG` / `EXR` 不能修改（FEAT-013 / 014），所以生成的股票记录金额在记录时就确定。之后修改 / 删除被覆盖的开仓批次（如改净额）只改变期权 `realizedPnl`，不再改股票成本 / 实收（规则 4）。
- 一次被指派 / 行权覆盖多个批次时，`Σnet` 是这些批次之和。

---

## 对各接口的影响（示例）

### `POST /api/option-trades/assignments`（FEAT-013 / 041，FEAT-061 起修订）

请求、检查顺序不变，只有以下两处变化：
- 检查第 7 步（FEAT-013 的 put 股票成本 > 0）不再会失败，因为 `purchaseAmount + fee > 0`；
- call 卖出实收 > 0 的检查只与费用有关，见「错误码」。

验收 1（场景 P：STO #1 2026-09-15 净收 150.00，2026-10-16 被指派，记录 = 期权交易 #2，生成股票记录 #1）的 `201` 响应：

```json
{
  "id": 2, "symbol": "ZEXA", "expirationDate": "2026-10-16", "strike": "40", "optionType": "PUT",
  "action": "ASG", "contracts": 1, "multiplier": 100, "netAmount": "0.00",
  "tradedAt": "2026-10-16T20:00:00Z", "tradedAtLocal": "2026-10-16T16:00:00",
  "cashChange": "-4000.00", "frozenChange": "-4000.00",
  "contractLabel": "ZEXA 2026-10-16 40 P",
  "coveredLots": [
    { "tradeId": 1, "action": "STO", "tradedAt": "2026-09-15T14:00:00Z", "tradedAtLocal": "2026-09-15T10:00:00",
      "contracts": 1, "netAmount": "150.00", "frozen": "4000.00" }
  ],
  "realizedPnl": "150.00",
  "assignment": {
    "assignmentDate": "2026-10-16", "assignmentFee": "0.00", "premium": "150.00", "shares": 100,
    "purchaseAmount": "4000.00", "stockCost": "4000.00", "stockCostPerShare": "40.0000",
    "saleAmount": null, "proceeds": null, "soldCost": null, "stockRealizedPnl": null, "soldLots": null,
    "stockTradeId": 1
  }
}
```

（只列相关字段，其余同 FEAT-013。）

- 验收 2（指派费 5.00）：`stockCost` `"4005.00"`、`stockCostPerShare` `"40.0500"`、`realizedPnl` `"150.00"`、`cashChange` `"-4005.00"`。
- 验收 4（场景 C：转入 100 股成本 3,900.00；STO 42 C 净收 80.00；2026-11-20 被指派）：
  - `realizedPnl` `"80.00"`；
  - `assignment.premium` `"80.00"`、`saleAmount` `"4200.00"`、`proceeds` `"4200.00"`、`soldCost` `"3900.00"`、`stockRealizedPnl` `"300.00"`；
  - `cashChange` `"4200.00"`。

### `POST /api/option-trades/exercises`（FEAT-014，FEAT-061 起修订）

- 验收 5（场景 LC：BTO 35 C 净付 260.00，2026-11-20 行权）：
  - `realizedPnl` `"-260.00"`；
  - `exercise.premium` `"260.00"`、`purchaseAmount` `"3500.00"`、`stockCost` `"3500.00"`、`stockCostPerShare` `"35.0000"`；
  - `cashChange` `"-3500.00"`。
- 验收 6（场景 LP：转入 100 股 3,900.00，BTO 38 P 净付 120.00，行权）：
  - `realizedPnl` `"-120.00"`；
  - `exercise.premium` `"120.00"`、`saleAmount` `"3800.00"`、`proceeds` `"3800.00"`、`soldCost` `"3900.00"`、`stockRealizedPnl` `"-100.00"`；
  - `cashChange` `"3800.00"`。

### 期权交易表示（`GET /api/option-trades`、`/{id}`）

`ASG` / `EXR` 行的 `realizedPnl` 与 `assignment` / `exercise` 按上表取值，读取时计算，所以已有记录在升级后马上按新口径显示。

### 股票记录（`/api/stock-trades/**`）

`ASSIGN_BUY` / `EXERCISE_BUY` 的 `amount` = 新 `stockCost`，`ASSIGN_SELL` / `EXERCISE_SELL` 的 `amount` = 新 `proceeds`。`pricePerShare` = `amount ÷ shares`。场景 P 的股票记录 #1：

```json
{ "id": 1, "type": "ASSIGN_BUY", "symbol": "ZEXA", "shares": 100, "amount": "4000.00", "cashChange": "0.00",
  "pricePerShare": "40.0000", "tradedAtLocal": "2026-10-16T16:00:00", "assignmentTradeId": 2, "editable": false, "deletable": false }
```

验收 3：之后 2026-11-10 卖出 100 股、净收 4,200.00（股票记录 #2）→ `soldCost` `"4000.00"`、`realizedPnl` `"200.00"`。

### `GET /api/closed-trades`（FEAT-006 / 040 / 013 / 041 / 014）

- `ASG` / `EXR` 期权行：`realizedPnl` = `openingNetTotal`（`closeNetAmount` `"0.00"`），不再是例外。
- `assignment` / `exercise` 行对象的字段不变，`stockCost` / `proceeds` 取新值。页面小字改为"得到 100 股 ZEXA，成本 4,000.00" / "交出 100 股 ZEXA，实收 4,200.00"，字段已经都有。
- 股票行（`ASSIGN_SELL` / `EXERCISE_SELL`、之后的 `SELL`）的 `closeNetAmount` / `openingNetTotal` / `realizedPnl` 随新金额变化。
- `filteredRealizedPnlTotal` 随之变化。

场景 P 期权行：

```json
{
  "type": "OPTION", "id": 2, "tradedAtLocal": "2026-10-16T16:00:00", "symbol": "ZEXA", "contractLabel": "ZEXA 2026-10-16 40 P",
  "action": "ASG", "closedDirection": "SHORT", "contracts": 1, "multiplier": 100,
  "openingNetTotal": "150.00", "openingNetPerContract": "150.00", "closeNetAmount": "0.00", "closeNetPerContract": "0.00",
  "realizedPnl": "150.00",
  "assignment": { "shares": 100, "stockCost": "4000.00", "proceeds": null, "stockTradeId": 1 }
}
```

验收 4（场景 C）：期权行 `"80.00"`，`ASSIGN_SELL` 行实收 `"4200.00"`、`realizedPnl` `"300.00"`。`filteredCount` 2，`filteredRealizedPnlTotal` `"380.00"`，与旧口径相同。

### `GET /api/pnl-summary`、`GET /api/dashboard`、`GET /api/positions/underlying-summary`

没有新字段。`ASG` / `EXR` 计入 `option`，金额 = 期权 `realizedPnl`，按指派 / 行权日期归属。笔数不变。

验收 3（场景 P 全部记录）：
- `startDate=2026-10-01&endDate=2026-10-31`：`option` `{ "closedCount": 1, "realizedPnl": "150.00" }`、`stock` `{ "closedCount": 0, "realizedPnl": "0.00" }`；
- 11 月：`option` `0.00`、`stock` `{ "closedCount": 1, "realizedPnl": "200.00" }`；
- 全年合计 `"350.00"`，与旧口径相同。

### `GET /api/statistics`（FEAT-031，FEAT-061 起修订，Q330）

图 D `winLoss`：
- 指派 / 行权的期权行**计入**胜负，按 `realizedPnl` 判断：> 0 胜、< 0 负、= 0.00 持平；
- `includedCount` = 全部已实现记录笔数 = `monthlyRealized.closedCount`；
- `excludedCount` 恒为 `0`，`excluded` 恒为 `[]`（字段保留，前端不再显示"未计入 N 笔（指派转入股票）"）；
- 直方图、平均、最大值都包含这些行。

图 A / C 的金额随新口径变化。图 B（净权利金）、图 E（结束方式）不变。

验收 9（场景 P 只到被指派）：`winLoss` `includedCount` 1、`winCount` 1、`excludedCount` 0、`excluded` `[]`、`largestWin` `"150.00"`。

### `GET /api/stock-positions`、`GET /api/option-positions` 及未实现盈亏（FEAT-011 / 017 / 048 / 059）

由指派 / 行权得到的批次，`originalCost` / `remainingCost` / `costPerShare` / 未实现盈亏都按新成本计算。没有新字段。

### 修改 / 删除被覆盖的开仓批次（FEAT-005 / 013 / 041 / 014，FEAT-061 起修订）

- 验收 7：场景 P 已被指派后，把 STO #1 的净额改为 160.00 →
  - `ASG` #2 `realizedPnl` `"160.00"`；
  - 股票记录 #1 `amount` 仍为 `"4000.00"`，卖出 #2 的 `realizedPnl` 仍为 `"200.00"`；
  - 审计 `sideEffects` 不写 `stockCost`（因为没有变化）。
- 合约重放的拒绝（`该开仓被 … 的被指派 … 覆盖`等）不变。
- 冻结 `frozenChange` 的连带改正和 `sideEffects` 照旧。

### 拆股 / 合股（FEAT-028 / 062，规则 5）

`stock_trade.amount` 存的是**拆股前**的原始成本 / 实收，拆股调整（股数、成本分摊、零股成本）在读取时重放（FEAT-028）。所以 V24 只需要重算原始金额，读取时自然"先按新成本重算，再套用拆股调整"（拆股不改总成本）。待入账零股的 `cost` 和零股入账的 `realizedPnl` 随之变化。

---

## 错误码（修订，无新增）

| code | FEAT-061 起 |
|------|------|
| `STOCK_COST_NOT_POSITIVE` | 不再返回（code 保留为已废弃） |
| `ASSIGNMENT_PROCEEDS_NOT_POSITIVE` | 只在 `saleAmount − assignmentFee ≤ 0` 时返回：`被指派后股票卖出实收将为 −5.00，请检查指派费`（文案不变）。修改开仓净额不再触发；`<改动>后被指派 #4 的股票卖出实收将为 …` 实际不会出现 |
| `EXERCISE_PROCEEDS_NOT_POSITIVE` | 只在 `saleAmount − exerciseFee ≤ 0` 时返回，文案改为：`行权后股票卖出实收将为 −5.00，请检查行权费`（为 0 时 `将为 0.00`）。修改开仓净额不再触发 |

---

## 迁移

### `V24__Premium_not_in_stock_cost.java`（Java 迁移，同 V18 / V21 的写法）

升级启动时按 Q60 先自动备份数据库（`DatabaseBackupBeforeMigration`，有待执行迁移就备份），再执行：

1. 对 `stock_trade` 中 `type IN ('ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL')` 的每一行，按 `option_trade_id` 取生成它的 `ASG` / `EXR` 记录的 `strike`、`assignment_fee`（行权费也存在这一列，V12），用该行的 `shares` 计算：
   - `ASSIGN_BUY` / `EXERCISE_BUY`：`amount` = `strike × shares` CEILING 到分 + `assignment_fee`；
   - `ASSIGN_SELL` / `EXERCISE_SELL`：`amount` = `strike × shares` DOWN 到分 − `assignment_fee`。
   计算与 `AssignmentTerms.purchaseAmount()` / `CallAssignmentTerms.saleAmount()` 相同（BigDecimal，scale 2）。
2. 卖出行算出的 `amount ≤ 0` → 迁移抛异常，整个迁移回滚、应用不启动。错误信息带股票记录 id 和金额，例：`V24：股票记录 #12（ASSIGN_SELL）重算后实收将为 −5.00，不能迁移`。按现有规则这种数据不应存在。
3. 只改上述 `amount`，**不改**以下内容：
   - 其它股票记录、期权记录、现金流水（`cash_ledger_entry`）、冻结；
   - `stock_sell_lot` / `option_close_lot`（只存批次与股数 / 张数）；
   - 审计记录：历史快照保持原样，也不写新审计（Q331）；
   - `has_audit_log`。
4. 不改表结构，没有新列、新约束。

期权 `realizedPnl`、股票卖出盈亏、汇总、统计都是读取时计算的，迁移后自动按新口径。

验收 8：升级前按旧口径保存的场景 P（`ASSIGN_BUY.amount` 3,850.00）和场景 C 的转入批次，升级后：
- `ASSIGN_BUY.amount` `"4000.00"`、`ASG` `realizedPnl` `"150.00"`、卖出 `realizedPnl` `"200.00"`；
- 转入批次成本仍为 `"3900.00"`；
- `GET /api/cash/summary` 的 `totalCash` / `frozenCash` / `availableCash` 与升级前完全相同。

### 测试 fixture 与迁移测试

- 测试用失败迁移 `backend/src/test/resources/db/failing-migration/V24__simulated_failure.sql` 改名为 `V25__simulated_failure.sql`。
- QA 的"最新迁移是 V23"断言（Feat051 / Feat054 / Feat028 / Feat062 的迁移测试）要改成 V24，并补充撤销 V24 的步骤。撤销方法：把这些行的 `amount` 改回旧口径的值，或直接构造旧值。

---

## 不在后端契约内（给其它方）

- **前端**（规则 7）：
  - 已平仓页顶部说明、被指派 / 行权行小字、被指派 / 行权弹窗的公式说明改为新口径；
  - 去掉 call 被指派的"暂定口径"字样（Q332）；
  - 统计页不再显示"未计入"。
  - 数字都用后端值，无新字段。
- **MCP**（规则 8，backend-dev 在实现阶段一并修改）：
  - 改写 `record_option_assignment` / `record_option_exercise` 说明中"realizedPnl 0.00 是因为权利金已并入股票"、`get_period_pnl` 说明中"被指派 / 行权的权利金……并入股票成本 / 实收"，以及 `mcp/README.md` 中的对应段落；
  - 工具、参数、输出字段不变。

## 已知限制

- 已有审计记录里的旧金额快照（如 `sideEffects` 的 `stockCost`）保持旧口径，不改写（Q331）。
- `premium` 字段的符号沿用各自需求：被指派为 `Σnet`，行权为正数 `−Σnet`。期权盈亏以 `realizedPnl` 为准。
