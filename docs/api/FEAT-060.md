# FEAT-060 MCP 记录拆股 / 合股、零股入账、设置交割现金（MCP 工具定义）

> **FEAT-070 修订**：MCP 新增工具 `record_cash_income`，共 19 个；拆股和零股工具的说明改为“不要用入金或股息记零股现金”。见 [FEAT-070.md](FEAT-070.md)。

口径：需求 [FEAT-060](../requirements/FEAT-060-mcp-stock-split.md) 规则 1–7，Q325–Q327；沿用 Q285–Q288、Q290–Q295、Q302，以及 FEAT-053 / 055 / 058 的 MCP 写法（`mcp/README.md`）。

本功能**不改后端**，只在 `mcp/` 里包装已有 REST：
- FEAT-028：`POST /api/stock-splits/preview`、`POST /api/stock-splits`、`POST /api/stock-splits/{id}/fraction-cash`、`GET /api/stock-trades`（查重）；
- FEAT-062：`optionAdjustments[]`、`PUT /api/adjusted-contracts/deliverable-cash`。

MCP 的"契约"是工具定义：名称、参数（zod schema，`strict`，拒绝未知参数）、返回、错误转述。示例中 ZEXA / ZEXA1 为虚构代码，账户 2 为虚构账户。

---

## 兼容性一览

| 工具 | 变化 |
|------|------|
| **新** `preview_stock_split` | 只读，试算（Q325，Q290 的例外） |
| **新** `record_stock_split` | 写，记录拆股 / 合股（含受影响期权的新代码），查重 |
| **新** `record_fractional_cash` | 写，零股现金入账，不查重 |
| **新** `set_adjusted_option_cash` | 写，设置 / 修改调整后合约的每张交割现金，不查重 |
| `list_stock_positions` | 参数不变；持仓新增 `pendingFractionalShares`、`pendingFractions[]`，批次新增 `splitAdjustments[]`（Q327）；说明加规则 6 的一句 |
| `list_option_positions` | 参数定义不变；持仓新增 `averageNetPerContract` 和 FEAT-062 的调整后合约字段，批次新增 `carriedFrom`；`symbol` 过滤也匹配 `deliverableSymbol`（见「待确认」1） |
| 其余 12 个工具 | 不变 |

工具总数 14 → **18**：
- 原有 14 个：`list_accounts`、`list_option_positions`、`record_option_open`、`record_option_close`、`record_option_assignment`、`record_option_exercise`、`record_option_expiration`、`list_stock_positions`、`record_stock_buy`、`record_stock_sell`、`record_stock_transfer_in`、`refresh_quotes`、`get_unrealized_pnl`、`get_period_pnl`；
- 新增 4 个，见上表。

---

## 共同约定（同 FEAT-053 / 055 / 058）

- `accountId`：整数，必填，先用 `list_accounts` 查（Q287）。不接受 `ALL`。
- 金额、行权价：**字符串**。传数字会被拒绝，文案 `金额请用字符串（如 "120.35"），不要用数字`（行权价、交割现金同样）。
- 比例：**整数**。传字符串会被拒绝，文案 `ratioOld 请用整数（如 8），不要用字符串`（`ratioNew` 同理）。
- 日期：字符串 `YYYY-MM-DD`，美东日期。格式与取值由后端校验，原样返回 400。
- `symbol`、`newSymbol`：去首尾空白、转大写后传给后端。
- schema 为 `strict`：未知参数（如 `ratio: "8:1"`、拆股带 `amount`、零股入账带 `allowDuplicate`）→ MCP 输入校验错误，不发任何请求。
- 后端 4xx：错误体原样返回，加 `httpStatus`，`isError: true`。5xx：另加 `hint`。
- 后端连不上：Q286 文本 `Option Manager 后端没有运行（<地址> 连不上），请先运行 start.cmd`，不含堆栈。
- 超时：每个请求 15 秒。
  - 只读请求超时：`Option Manager 后端没有响应（<地址> 超时），请确认后端正在运行（start.cmd）后重试`。
  - **写入请求**超时、断线、5xx 或响应不是 JSON：返回失败，并写明规则 4 的提示（各工具的提示见下）。工具从不自动重试，只发一次写入请求。
- 响应结构不符合约定：`后端返回了意外的响应（结构不符合约定）。请确认 <地址> 上运行的是 Option Manager 后端`。
- annotations：
  - 试算：`readOnlyHint: true, idempotentHint: true, openWorldHint: false`；
  - 写工具：`readOnlyHint: false, destructiveHint: false, openWorldHint: false`。`idempotentHint` 在 `set_adjusted_option_cash` 为 `true`，另两个为 `false`。
- 工具说明（description）：每个新工具写全规则 5 中适用于它的各点，不依赖 AI 读过别的工具；每个说明 **< 2048 个字符**（单元测试检查）。

---

## `preview_stock_split`（只读，Q325）

**后端**：`POST /api/stock-splits/preview`，不写数据。

| 参数 | 类型 | 必填 | 传给后端 |
|------|------|------|------|
| `accountId` | integer | ✓ | 请求头 `X-Account-Id` |
| `symbol` | string | ✓ | `symbol` |
| `effectiveDate` | string `YYYY-MM-DD` | ✓ | `effectiveDate` |
| `ratioOld` / `ratioNew` | integer | ✓ | `ratioOld` / `ratioNew` |
| `adjustedOptions` | array | ○ | `optionAdjustments`（逐项同名字段：`expirationDate`、`strike`（字符串）、`optionType`（`CALL` / `PUT`）、`newSymbol`） |

没有 `note`、`allowDuplicate`。

`adjustedOptions` 的规则：
- 不传或 `[]`：后端按默认新代码（`symbol + "1"`）试算，结果中 `options[].newSymbolDefault` 只是预填值。
- 每项的 `newSymbol` 必须是非空字符串。空串在后端返回 400（FEAT-062 已确认做法 10）；想用默认值时，整项不要传。

**成功**：后端拆股明细对象原样返回（FEAT-028 + FEAT-062）。包括：
- `symbol`、`kind`、`ratioLabel`、`effectiveAtLocal`；
- `sharesBefore` / `sharesAfter`、`costBefore` / `costAfter`、`averageCostAfter`；
- `fraction`：`fractionalShares`、`cost`、`sourceLot`；
- `lots[]`：每批调整前 / 后股数与成本；
- `options[]`：受影响期权。每项含：
  - `contractLabel`、`direction`、`contracts`；
  - `openingNetTotal`、`averageNetPerContract`、`frozenCash`；
  - `lots[]`；
  - `newSymbol`、`newSymbolDefault`、`newSymbolProblem`、`newContractLabel`；
  - `deliverableSymbol`、`deliverableSharesPerContract`；
  - `coveredShares`。

验收 1（场景 S）示例：

```json
{
  "symbol": "ZEXA", "kind": "REVERSE_SPLIT", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1",
  "effectiveDate": "2026-12-07", "effectiveAt": "2026-12-07T14:30:00Z", "effectiveAtLocal": "2026-12-07T09:30:00",
  "sharesBefore": 124, "sharesAfter": 15, "costBefore": "1172.00", "costAfter": "1132.87", "averageCostAfter": "75.5247",
  "fraction": { "fractionalShares": "0.5000", "cost": "39.13", "sourceLot": { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01" }, "status": null, "cashTradeId": null, "cashAmount": null, "receivedDate": null, "realizedPnl": null },
  "lots": [
    { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01", "sharesBefore": 90, "costBefore": "900.00", "sharesAfter": 11, "costAfter": "860.87", "costPerShareAfter": "78.2609", "fractionSource": true },
    { "tradeId": 2, "type": "BUY", "tradedAt": "2026-11-10T15:00:00Z", "tradedAtLocal": "2026-11-10T10:00:00", "tradeDate": null, "sharesBefore": 34, "costBefore": "272.00", "sharesAfter": 4, "costAfter": "272.00", "costPerShareAfter": "68.0000", "fractionSource": false }
  ],
  "options": []
}
```

**失败**：后端拒绝原样返回（如 R1 生效日晚于今天、R3 没有持股、`STOCK_SPLIT_LATER_OPTION_RECORDS`）。试算超时按只读处理，不带"可能已经记入"。

**说明要点**（规则 5 a、b、c、f、g、h、i）：
- 比例、生效日只能来自用户或券商记录，缺了先问，不推测。
- 比例方向是"旧 : 新"（8 并 1 → 8、1；1 拆 2 → 1、2），复述说"每 8 股变 1 股"。
- 把 `sharesAfter`、零股请用户与券商显示的新股数核对。
- 有 `options[]` 时，逐个向用户要券商显示的新代码，不用 `newSymbolDefault` 代替。
- 生效日是券商公告的生效日（美东），每个账户分别试算。
- 不要用买卖 / 转入 / 入金代替拆股。
- 试算不写入；确认后再用 `record_stock_split`。

---

## `record_stock_split`（写）

**后端**：先查重（见下），再 `POST /api/stock-splits`。

| 参数 | 类型 | 必填 | 传给后端 |
|------|------|------|------|
| `accountId` | integer | ✓ | 请求头 |
| `symbol` / `effectiveDate` / `ratioOld` / `ratioNew` | 同试算 | ✓ | 同名 |
| `adjustedOptions` | array | 有受影响期权时 ✓（后端判断） | `optionAdjustments` |
| `note` | string | ○ | `note` |
| `allowDuplicate` | boolean | ○ | 不传给后端；`true` 跳过查重 |

有受影响期权却没带 `adjustedOptions`：MCP 不预判，由后端返回 422 `STOCK_SPLIT_OPTION_SYMBOL_REQUIRED`（`请填写 ZEXA 2027-01-15 5C 调整后的代码`）。

**防重复（规则 3，Q326）**：
- 查询：`GET /api/stock-trades?symbol=<symbol>&type=SPLIT&page=1..&size=100`，翻完全部页。
- 判定为重复：已有记录满足 `type` = `SPLIT`、`symbol` 相同、`split.ratioOld` = `ratioOld` 且 `split.ratioNew` = `ratioNew`。**不看生效日。**
- 找到重复 → 不写入，返回 `isError: true`：

```json
{
  "code": "DUPLICATE_SUSPECTED",
  "message": "疑似重复录入：本账户已有相同比例的拆股 / 合股记录（记录 id 4：ZEXA 合股 8 : 1，生效日 2026-12-07），本次没有录入。请先向用户确认；如果确实是另一次相同比例的拆股 / 合股，加参数 allowDuplicate: true 再调用。",
  "existingTradeIds": [4],
  "existingTrades": [
    { "id": 4, "symbol": "ZEXA", "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1", "tradedAtLocal": "2026-12-07T09:30:00" }
  ]
}
```

- `existingTrades[]` 的字段：`effectiveDate` = 记录的 `tradeDate`；`ratioOld`、`ratioNew`、`ratioLabel` 取自 `split`。只列这几个字段，不带整条记录。
- 查重没有完成（连不上、超时、5xx、响应不符合约定）→ 不写入，按只读失败返回。
- 查重被后端以 4xx 拒绝 → 跳过查重，直接写入，由写接口报错。

**成功**：后端 `201` 的 `SPLIT` 股票记录原样返回（FEAT-028「保存」）。其中：
- `split.fraction.status` 为 `"PENDING"`：有待入账零股，零股标识 = 本记录 `id`；
- `split.options[]` 为已保存的期权调整，含 `removeTradeId`（`SPLIT_REMOVE`）、`lots[].adjustedTradeId`（`SPLIT_OPEN`）、`adjustedContractId`、`openingNetTotal`、`averageNetPerContract`。

验收 4（场景 P）的 `split.options[0]`：

```json
{
  "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL", "contractLabel": "ZEXA 2027-01-15 5 C",
  "direction": "SHORT", "contracts": 1, "multiplier": 100, "openingNetTotal": "13.80", "averageNetPerContract": "13.80", "frozenCash": "0.00",
  "lots": [ { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00", "contracts": 1, "netAmount": "13.80", "frozen": "0.00", "adjustedTradeId": 3 } ],
  "newSymbol": "ZEXA1", "newSymbolDefault": "ZEXA1", "newSymbolProblem": null, "newContractLabel": "ZEXA1 2027-01-15 5 C",
  "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 12, "deliverableCashPerContract": null, "coveredShares": 12,
  "adjustedContractId": 1, "removeTradeId": 2
}
```

移除旧合约的已实现盈亏恒为 `"0.00"`（FEAT-062 Q333，`SPLIT_REMOVE` 不计盈亏），后端明细里没有这个字段，见「已确认的做法」2。

**写入超时 / 5xx 的提示**：`可能已经记入，不要直接重试；先用 list_stock_positions 核对（有期权时也用 list_option_positions）`。

**说明要点**（规则 5 a、b、c、d、f、g、h、i）：
- 先 `preview_stock_split`，请用户与券商核对新股数。
- 复述账户、标的、生效日、比例（"每 8 股变 1 股"），以及每个旧合约 → 新代码，确认后调用。
- 新代码由用户按券商显示提供，不编造。不要为了录入先平仓或作废旧期权。券商显示的调整后合约价格是占位数字，不要据此设手动 mark。
- 零股不在此时填，记录后挂为待现金入账。
- 不能修改 / 删除，记错只能到网页处理（拆股只能删最近一次）。
- 防重复说明同上。

---

## `record_fractional_cash`（写）

**后端**：`POST /api/stock-splits/{fractionId}/fraction-cash`，不查重。

| 参数 | 类型 | 必填 | 传给后端 |
|------|------|------|------|
| `accountId` | integer | ✓ | 请求头 |
| `fractionId` | integer | ✓ | 路径 `{id}`。= `list_stock_positions` 中 `pendingFractions[].splitTradeId`（所属拆股记录 id） |
| `amount` | string | ✓ | `amount`（到账总额，不是每股价格；`"0.00"` 允许） |
| `cashDate` | string `YYYY-MM-DD` | ✓ | `receivedDate` |
| `note` | string | ○ | `note` |

没有 `allowDuplicate`；传了按未知参数拒绝。

**成功**：后端 `201` 的 `FRACTION_CASH` 股票记录原样返回。其中 `fractionalShares`、`amount`（实收）、`soldCost`（零股成本）、`realizedPnl`、`cashChange`、`splitTradeId`。验收 3：`realizedPnl` `"6.87"`、`cashChange` `"46.00"`。

**失败**（原样返回）：
- `cashDate` 早于生效日 → 400（`零股到账日期不能早于生效日（2026-12-07）`）；
- 晚于今天 → 400；
- id 不存在或不属于该账户 → 404；
- 没有零股 → 422 `STOCK_SPLIT_NO_FRACTION`；
- 已入账 → 422 `STOCK_SPLIT_FRACTION_ALREADY_SETTLED`（`该零股已经入账`）。

**写入超时 / 5xx 的提示**：`可能已经记入，不要直接重试；先用 list_stock_positions 核对该零股是否还在待入账`。

**说明要点**（规则 5 d、e、f、g、i）：
- 金额和到账日期必须是用户说的券商实际入账数（总额），不得估算。
- 先用 `list_stock_positions` 找到待入账零股（`pendingFractions[]`），复述标的、零股股数、金额、日期，确认后调用。
- 同一标的有多条待入账零股时，按生效日复述，由用户指定。
- 不要用入金或股票卖出代替。
- 不能修改 / 删除，记错只能到网页处理。

---

## `set_adjusted_option_cash`（写，FEAT-062 规则 4）

**后端**：`PUT /api/adjusted-contracts/deliverable-cash`，不查重（同一值再设一次后端不写审计，无害）。

| 参数 | 类型 | 必填 | 传给后端 |
|------|------|------|------|
| `accountId` | integer | ✓ | 请求头 |
| `symbol` | string | ✓ | `symbol`（调整后合约的新代码，如 `ZEXA1`） |
| `expirationDate` | string `YYYY-MM-DD` | ✓ | `expirationDate` |
| `strike` | string | ✓ | `strike` |
| `optionType` | `CALL` / `PUT` | ✓ | `optionType` |
| `cashPerContract` | string | ✓ | `deliverableCashPerContract`（每张合约交割的现金总额，≥ 0） |

不提供清空（回到"未定"）：`cashPerContract` 不接受 `null`，清空在网页做，见「待确认」3。

**成功**：后端调整后合约对象原样返回（FEAT-062）。包括：
- `contractLabel`、`originalContractLabel`；
- `deliverableSymbol`、`deliverableSharesPerContract`、`deliverableCashPerContract`、`deliverableCashPending`；
- `adjustmentLabel`、`splitRatioLabel` 等。

验收 4：`deliverableCashPerContract` `"22.50"`、`deliverableCashPending` `false`、`adjustmentLabel` `"调整后（每张 12 股 + 现金 22.50）"`。

**失败**（原样返回）：
- 不是调整后合约，或该账户没有 → 422 `ADJUSTED_CONTRACT_NOT_FOUND`（`该账户没有调整后合约 ZEXA 2027-01-15 5C`）；
- 金额为负数或超过 2 位小数 → 400。

**写入超时 / 5xx 的提示**：`可能已经保存，不要直接重试；先用 list_option_positions 核对该合约的 deliverableCashPerContract`。

**说明要点**（规则 5 j、i）：
- 每张交割现金须来自用户或券商 / OCC 公告，不按零股比例估算。
- 复述合约（新代码 + 到期日 + 行权价 + 类型）和金额，确认后调用。
- 它只影响估值，不影响已实现、覆盖、现金。
- 本 MCP 不能撤销，改错可以再调一次设成正确值。

---

## `list_stock_positions`（修订，Q327 / 规则 6）

参数不变。每个持仓在原字段（`symbol`、`shares`、`coveredShares`、`availableShares`、`totalCost`、`averageCost`）之外，原样带出：
- `pendingFractionalShares`：string 或 `null`；
- `pendingFractions[]`：字段同 FEAT-028，有 `splitTradeId`（= `record_fractional_cash` 的 `fractionId`）、`effectiveDate`、`ratioOld`、`ratioNew`、`ratioLabel`、`fractionalShares`、`cost`、`sourceLot`。

每个批次在原字段之外原样带出 `splitAdjustments[]`：`splitTradeId`、`effectiveDate`、`ratioOld`、`ratioNew`、`ratioLabel`、`sharesBefore`、`sharesAfter`、`costBefore`、`costAfter`。

持股为 0、只有待入账零股的标的也会出现一行（`shares` 0、`lots` `[]`），与后端一致。

说明加一句：`originalShares 是录入时的股数，有 splitAdjustments 时以 remainingShares 为准；待入账零股（pendingFractions）不算持股，零股现金到账后用 record_fractional_cash 入账`。

验收 2 的 ZEXA 持仓（MCP 输出）：

```json
{
  "symbol": "ZEXA", "shares": 15, "coveredShares": 0, "availableShares": 15, "totalCost": "1132.87", "averageCost": "75.5247",
  "pendingFractionalShares": "0.5000",
  "pendingFractions": [ { "splitTradeId": 4, "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1", "fractionalShares": "0.5000", "cost": "39.13", "sourceLot": { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01" } } ],
  "lots": [
    { "tradeId": 1, "type": "TRANSFER_IN", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01", "originalShares": 100, "remainingShares": 11, "originalCost": "1000.00", "remainingCost": "860.87", "note": null,
      "splitAdjustments": [ { "splitTradeId": 4, "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1", "sharesBefore": 90, "sharesAfter": 11, "costBefore": "900.00", "costAfter": "860.87" } ] },
    { "tradeId": 2, "type": "BUY", "tradedAtLocal": "2026-11-10T10:00:00", "tradeDate": null, "originalShares": 34, "remainingShares": 4, "originalCost": "272.00", "remainingCost": "272.00", "note": null,
      "splitAdjustments": [ { "splitTradeId": 4, "effectiveDate": "2026-12-07", "ratioOld": 8, "ratioNew": 1, "ratioLabel": "合股 8 : 1", "sharesBefore": 34, "sharesAfter": 4, "costBefore": "272.00", "costAfter": "272.00" } ] }
  ]
}
```

---

## `list_option_positions`（修订，规则 7）

参数定义不变。每个持仓在原字段之外，原样带出以下字段（后端有就带）：
- `averageNetPerContract`：验收 4 要求；
- `adjusted`、`adjustedContractId`、`adjustmentLabel`；
- `deliverableSymbol`、`deliverableSharesPerContract`、`deliverableCashPerContract`；
- `deliverableCashPending`：即"交割现金未定"标记；
- `splitRatioLabel`、`splitEffectiveDate`；
- `valuationSource`、`valuationLabel`：估值来源。

每个批次在原字段之外带出 `carriedFrom`。结转批次的 `action` 为 `SPLIT_OPEN`，`tradedAtLocal` 为原开仓时间（后端已如此）。

`symbol` 过滤（MCP 内）：匹配 `symbol` 或 `deliverableSymbol`（大小写不敏感），所以 `symbol: "ZEXA"` 会带出 ZEXA1 的调整后合约（同后端交易列表的 `symbol` 筛选，见「待确认」1）。

说明加一句：`adjusted 为 true 的是拆股 / 合股调整后的合约：每张交割 deliverableSharesPerContract 股 deliverableSymbol 加 deliverableCashPerContract 现金（null = 未定，deliverableCashPending），不能记被指派 / 行权，到期作废或平仓照常；交割现金到账公告后用 set_adjusted_option_cash 设置`。

验收 4 的 ZEXA1 持仓（节选新增字段）：

```json
{
  "symbol": "ZEXA1", "contractLabel": "ZEXA1 2027-01-15 5 C", "direction": "SHORT", "contracts": 1,
  "openingNetTotal": "13.80", "averageNetPerContract": "13.80",
  "adjusted": true, "adjustedContractId": 1, "adjustmentLabel": "调整后（每张 12 股 + 现金）",
  "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 12, "deliverableCashPerContract": null, "deliverableCashPending": true,
  "splitRatioLabel": "合股 8 : 1", "splitEffectiveDate": "2026-12-07",
  "valuationSource": null, "valuationLabel": null,
  "assignable": false, "exercisable": false,
  "lots": [ { "tradeId": 3, "action": "SPLIT_OPEN", "tradedAtLocal": "2026-11-25T10:00:00", "remainingContracts": 1, "remainingNetAmount": "13.80", "remainingFrozen": "0.00", "closeDefault": true, "note": null,
              "carriedFrom": { "tradeId": 1, "action": "STO" } } ]
}
```

`valuationSource`：能估值时为 `QUOTE` / `MANUAL_MARK` / `DELIVERABLE`（调整后合约按交割物估值），不能估值（无报价、已到期待处理）时为 `null`。普通合约行 `adjusted` 为 `false`，调整后合约的其它字段为 `null`。批次 `carriedFrom` 为 `{ tradeId, action }`（原开仓批次），普通批次为 `null`。

---

## 验收与测试对应（实现阶段）

- MCP 单元测试（`mcp/test/`，模拟 HTTP），对应验收 5–9：
  - 参数被拒且不发请求；
  - 查重的三种分支；
  - 超时 / 500 时写入只发一次、带提示；
  - 后端没有运行时返回 Q286 文本；
  - 工具总数 18、原 14 个 schema 不变、说明长度 < 2048 且含各要点。
- 验收 1–4 的数字来自后端，由 QA 对真实后端（测试 profile）用 MCP 客户端核对。

## 文档

- `mcp/README.md`：工具表加 4 行；"拆股 / 合股与零股"一节（比例方向、先试算、零股入账、交割现金、记错的后果）；失败与防重复两节补充；"更新后需重新构建并重启会话"。
- `docs/architecture.md` 的 MCP 一节加 FEAT-060。

---

## 已确认的做法（主会话确认 2026-12-08；原为待确认）

1. **`list_option_positions` 的 `symbol` 过滤也匹配 `deliverableSymbol`。**
   - 暂定：匹配，这样问"ZEXA 的期权"能看到 ZEXA1。这是已有参数的语义扩展，没有调整后合约时结果不变。
   - 如果要求"原有 14 个参数完全不变"，则改为只匹配 `symbol`，并在说明里提示用新代码查。
2. **验收 4 "返回移除已实现 0.00"。**
   - 现状：后端 `split.options[]` 没有移除记录的已实现字段，它恒为 0（Q333）。
   - 暂定：MCP 原样返回后端 JSON，不另造字段，在工具说明里写明"移除旧合约不计盈亏（0.00）"。QA 可通过 `removeTradeId` 在网页或交易列表核对 `SPLIT_REMOVE` 的 `realizedPnl` `"0.00"`。
   - 如需在返回里出现该值，可以由后端在 `options[]` 加 `removedRealizedPnl`（小改动，违背"不改 backend"的预期），或由 MCP 再查一次交易。
3. **`set_adjusted_option_cash` 不提供清空。**
   - 暂定：`cashPerContract` 必填字符串。清空（回到"未定"）只在网页做，避免 AI 误清。
   - 需求只写了"设置或修改"。
4. **零股参数名用需求的 `fractionId`。**
   - 它的值是 `pendingFractions[].splitTradeId`，持仓输出保持后端字段名不改名。
   - 如果希望两边同名，可改为 `splitTradeId`。
5. **拆股查重的 `existingTrades[]` 只列精简字段**（id、标的、生效日、比例），不带整条记录。
   - 理由：整条 `split` 明细很长，会让失败消息难读。

**主会话确认 2026-12-08**：以上 5 个暂定做法全部确认：
1. symbol 过滤也匹配交割标的；
2. 原样返回，工具说明写明移除旧合约的已实现盈亏恒为 0.00，不另造字段；
3. 不提供清空；
4. 参数名用 fractionId；
5. existingTrades 只列摘要字段。
