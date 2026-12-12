# FEAT-062 拆股 / 合股时的期权调整（移除旧合约、结转到调整后合约、交割物估值）

口径：需求 [FEAT-062](../requirements/FEAT-062-split-option-adjustment.md) 规则 1–10，Q333–Q338：
- Q333 B：权利金结转，旧合约移除不计盈亏；
- Q334 A：合约带交割标的 / 每张交割股数 / 每张交割现金，不能被指派 / 行权；
- Q335 A：put 冻结原样转移；
- Q336 A：拆股与合股同样处理；
- Q337 A：新代码由用户逐个填写，预填"原代码 + 1"；
- Q338 A：调整后合约不算 Greeks。

沿用 FEAT-028 规则 1–12（本需求取代其规则 9 / R6），以及 Q7、Q18、Q21 / Q255、Q63、Q78、Q140、Q150、Q152–Q155。

示例中 ZEXA / ZEXA1 是虚构代码，账户 2 / 4 是虚构账户，金额虚构。所有接口要求 `X-Account-Id`（FEAT-033）；写接口收到 `ALL` → 400 `ALL_ACCOUNTS_READ_ONLY`，只读列表在 `ALL` 下照常带出新字段 / 新类型。

---

## 兼容性一览

| 接口 | 新增（兼容） | **行为变化** |
|------|-------------|-------------|
| **新** `PUT /api/adjusted-contracts/deliverable-cash` | 设置 / 修改 / 清空调整后合约的每张交割现金（写审计） | — |
| `POST /api/stock-splits/preview`、`POST /api/stock-splits`（FEAT-028） | 请求新字段 `optionAdjustments[]`；拆股明细对象新字段 `options[]` | **R6 `STOCK_SPLIT_OPEN_OPTIONS` 不再返回**：拆股时点有未平期权时改为移除旧合约 + 结转；保存时有受影响期权必须给每个填新代码，否则 422；新的 422 见「保存的检查」 |
| `GET` / `DELETE /api/stock-splits/{id}`、股票记录 `SPLIT` 的 `split` 字段 | `split.options[]` | `DELETE`：调整后合约之后有平仓 / 作废 → 422 `STOCK_SPLIT_ADJUSTED_OPTION_USED`；删除时一并删除移除、结转和调整后合约，恢复旧持仓 |
| 期权交易表示（`/api/option-trades/**`，含 `ALL`） | `action` 新取值 `SPLIT_REMOVE`、`SPLIT_OPEN`；新字段 `splitTradeId`、`splitDirection`、`carriedFrom`、`adjustedContract`、`deliverableSymbol` | `SPLIT_OPEN` 的 `tradedAt` 是拆股时点（开仓时间见 `carriedFrom`） |
| `GET /api/option-trades`（FEAT-002） | `action` 筛选接受 `SPLIT_REMOVE`、`SPLIT_OPEN` | `symbol` 筛选也匹配 `deliverableSymbol`（筛 ZEXA 会带出 ZEXA1 调整后合约的记录）；`action` 非法值的文案加上新取值 |
| 期权写接口（开仓、平仓、修改、删除、到期作废 / 批量、被指派、行权、调整到期日） | — | 见「对期权写操作的影响」：拆股时点及之前的期权记录锁定（`STOCK_SPLIT_LOCKED` 期权文案）；对 `SPLIT_*` 记录的 `PUT` / `DELETE` → 422 `OPTION_TRADE_FROM_SPLIT`；调整后合约被指派 / 行权 → 422 `OPTION_ADJUSTED_NOT_DELIVERABLE`；在调整后合约上新开仓 → 422 `OPTION_ADJUSTED_CONTRACT_OPEN`；调整后合约不能调整到期日 |
| `GET /api/option-positions`（含 `ALL`） | 行新字段 `adjusted`、`adjustedContractId`、`deliverableSymbol`、`deliverableSharesPerContract`、`deliverableCashPerContract`、`deliverableCashPending`、`adjustmentLabel`、`splitTradeId`、`splitRatioLabel`、`splitEffectiveDate`、`valuationSource`、`valuationLabel`、`deliverableValuePerContract`；`lots[]` 新字段 `carriedFrom` | 调整后合约行：`underlyingQuote` 为**交割标的**的行情；`optionQuote` 无自动报价；市值按交割物估值；`greeks.status` 新取值 `NOT_APPLICABLE`；不能被指派 / 行权 / 调整到期日；覆盖按交割股数；批次的 `tradedAt` 为原开仓时间 |
| `GET /api/stock-positions`（含 `ALL`） | — | `coveredShares` / `availableShares` 计入以该股票为交割标的的调整后空头 call（交割股数 × 张数） |
| `GET /api/closed-trades`（含 `ALL`） | 期权行新字段 `deliverableSymbol`；`coveredLots[]` 新字段 `carriedFrom` | `SPLIT_REMOVE` **不是**已实现记录，不出现；`symbol` 筛选也匹配 `deliverableSymbol` |
| `GET /api/pnl-summary`、`GET /api/dashboard`、`GET /api/statistics`、`GET /api/positions/underlying-summary` | — | 调整后合约的平仓 / 作废按**交割标的**归入 `bySymbol` / 分组；`SPLIT_REMOVE` / `SPLIT_OPEN` 不计笔数、金额、权利金 |
| `GET /api/positions/unrealized-summary` | — | 调整后合约行按交割物估值计入（`OK` 时） |
| `GET /api/positions/greeks-summary` | 组与全组合新字段 `adjustedCount` | 调整后合约行归入交割标的的组，但不计入 Greeks；`excludedLabel` 可多出"N 个调整后合约不算 Greeks" |
| `/api/market-data/**`（FEAT-016） | — | 跟踪标的包含未过期调整后合约的交割标的；调整后合约不跟踪、不拉取；手动标的价的"持有"判断计入交割标的；调整后合约可设手动 mark |
| `GET /api/audit-log` | `objectType` 新取值 `ADJUSTED_CONTRACT` | 删除拆股的审计 `before` 新增 `options` |
| `GET /api/cash/**` | — | 无变化：移除、结转都不产生流水，冻结原样留在原开仓流水上 |

---

## 概念

- **受影响的期权持仓**（规则 1，Q336）：拆股时点（生效日美东 09:30，FEAT-028 规则 2）该账户、该标的（`symbol` = 拆股标的）的每个未平期权持仓，包括多头 / 空头、call / put、已过到期日未处理的。按 FEAT-028 R6 的口径计算：该时点及之前（含 09:30 整）的记录都算在拆股之前。拆股和合股处理相同。
  - 调整后合约在之后的拆股中**不再调整**：它的 `symbol` 是新代码，不是拆股标的。见「已知限制」。
- **调整后合约**（规则 2、4）：每个受影响持仓对应一个。
  - 合约字段：`symbol` = 用户填写的新代码；到期日、行权价、call / put、multiplier 同旧合约。
  - 三个属性（Q334）：
    - **交割标的** `deliverableSymbol` = 拆股标的；
    - **每张交割股数** `deliverableSharesPerContract` = ⌊multiplier × `ratioNew` ÷ `ratioOld`⌋（multiplier 100：8 : 1 → 12，1 : 2 → 200，1000 : 1 → 0）；
    - **每张交割现金** `deliverableCashPerContract`：初始为 `null`（未定），之后可以设置、修改或清空（≥ 0.00，2 位小数），只影响估值。
  - 存为一条"调整后合约"记录（`adjustedContractId`），属于该账户和该拆股。
  - **普通合约**不存这三个属性，读取时给出：交割标的 = 自己的 `symbol`，每张交割股数 = multiplier，交割现金 = `null`，`deliverableCashPending` = `false`。
- **新代码**（规则 2，Q337）：
  - 默认（预填）= 旧合约的 `symbol` + `"1"`，超过 10 个字符时不预填（`null`）。
  - 规范化同 FEAT-001：去首尾空白、转大写。校验：1–10 位，只能是字母和数字；不能等于拆股标的。
  - 该账户中如果已有**同代码、同到期日、同行权价、同类型**的期权记录（任何时间、任何动作），拒绝。
  - 同一次拆股的几个持仓可以填同一个代码，因为它们的到期日 / 行权价 / 类型不同，不会冲突。
- **两种新记录**（规则 3，Q333）：都是 `option_trade` 行，由系统生成，不能单独修改或删除，只能随拆股记录一起删除。时间都 = 拆股时点（`effectiveAt`）。
  - `SPLIT_REMOVE`（拆股移除）：在旧合约上，整笔移除该持仓的全部剩余批次。
    - 方向见 `splitDirection`；张数 = 持仓张数；净额 `"0.00"`；已实现 `"0.00"`。
    - 不产生现金流水；`cashChange` / `frozenChange` 为 `"0.00"`。
    - 不是已实现记录：不进已平仓、盈亏汇总、统计的笔数和金额。
  - `SPLIT_OPEN`（拆股调整开仓）：在调整后合约上，旧持仓的**每个剩余批次**结转为一笔，按原 FIFO 顺序录入，所以 id 递增、FIFO 顺序不变。
    - 张数 = 该批剩余张数；净额 = 该批剩余开仓净额（含手续费，Q6）；冻结 = 该批剩余冻结（Q335）；方向同原批次。
    - 不产生现金流水：冻结仍记在原开仓流水上，之后平仓 / 作废时由平仓流水释放，所以现金汇总、冻结合计都不变。
    - `carriedFrom` 指向原开仓记录（`tradeId`、`action`、原开仓时间）。
    - 作为批次显示时（持仓、平仓所选批次、已平仓 `coveredLots`），**开仓时间显示原开仓时间**（规则 3）。
- **之后的操作**（规则 8，Q334 A）：
  - 调整后合约可以平仓（BTC / STC，可选批次，FEAT-051）和到期作废（EXP、批量作废）。已实现按结转的开仓净额计算，与普通合约相同。
  - 不能被指派 / 行权，不能在其上新开仓，不能调整到期日。
  - 平仓、作废记录的 `symbol` 是新代码，`deliverableSymbol` 是交割标的。
- **覆盖**（规则 5，Q78）：调整后空头 call 的批次需要股数 = 每张交割股数 × 剩余张数，占用**交割标的**的持股。FEAT-039 E1 / E2 / E3 及持仓、股票持仓的覆盖字段都按此计算。
  - 结转批次的覆盖状态（`CHECKED` / `LEGACY`）沿用原批次。
- **按标的归属**：覆盖、按标的分组（FEAT-021 / 023）、按标的盈亏（`pnl-summary.bySymbol`、统计图 C）、Greeks 汇总分组都按 `deliverableSymbol`。普通合约的 `deliverableSymbol` = `symbol`，所以已有结果不变。
- **锁定**（规则 10）：FEAT-028 规则 10 扩展到期权。
  - 该账户中 `deliverableSymbol` = 拆股标的的期权记录（普通合约和调整后合约都算），`tradedAt` ≤ 该标的最近一次拆股的 `effectiveAt` 时，不能新增、修改、删除，也不能把时间改进这个范围。
  - 拒绝：422 `STOCK_SPLIT_LOCKED`（期权文案，见错误码）。

### 估值（规则 7，Q338）

调整后合约不取行情。持仓行按下面的顺序判定，先命中的为准：

1. `EXPIRED_PENDING`：同 FEAT-017，已过到期日 → 不计算。
2. **手动 mark**：有手动 mark 时，每张价值 = mark × multiplier。`valuationSource` = `MANUAL_MARK`，手动 mark 优先。
3. **交割物估值**：交割标的的显示用价格 P 不为 `null`（含手动标的价）时，`valuationSource` = `DELIVERABLE`。设 S = 每张交割股数，C = 每张交割现金（`null` 时按 `0` 计算，并标"交割现金未定"），K = 行权价，M = multiplier：
   - call 每张价值 = max(0, S × P + C − K × M)
   - put 每张价值 = max(0, K × M − S × P − C)
4. `NO_QUOTE`：既没有手动 mark，交割标的也没有报价 → `无报价`。

取整与符号：
- **市值** = 每张价值（精确值）× 张数，HALF_UP 到分；多头为正、空头为负。
- **未实现盈亏** = `openingNetTotal` + 市值；百分比同 FEAT-017。
- `deliverableValuePerContract` 是每张价值 HALF_UP 到分，仅供显示。
- 批次市值的分摊同 FEAT-048。

`valuationLabel` 的取值：
- `MANUAL_MARK` → `手动 mark`
- `DELIVERABLE` → `按交割物估值`；交割现金为 `null` 时为 `按交割物估值、交割现金未定`
- 其它 → `null`

普通合约：`valuationSource` 为 `QUOTE`（`optionQuote.manual = false`）或 `MANUAL_MARK`（有手动 mark），`unrealizedStatus ≠ OK` 时为 `null`；`valuationLabel` 恒为 `null`，计算不变。

### 显示格式

- **合约简写**（用于 `message`）：`<symbol> <到期日> <行权价去尾零><C|P>`，如 `ZEXA 2027-01-15 5C`、`ZEXA1 2027-01-15 5C`。JSON 中的 `contractLabel` 仍为 FEAT-001 格式（`ZEXA1 2027-01-15 5 C`）。
- **`adjustmentLabel`**（规则 4 的页面标签）：
  - `调整后（每张 12 股 + 现金）`：交割现金为 `null`；
  - `调整后（每张 12 股 + 现金 22.50）`：交割现金 > 0；
  - `调整后（每张 12 股）`：交割现金为 `0.00`；
  - 交割股数为 0 时去掉"12 股 + "，如 `调整后（每张现金 22.50）` / `调整后（每张现金）`。
  - 普通合约为 `null`。

---

## 拆股请求：`optionAdjustments`（FEAT-028 试算与保存共用）

```json
{
  "symbol": "ZEXA",
  "effectiveDate": "2026-12-07",
  "ratioOld": 8,
  "ratioNew": 1,
  "note": null,
  "optionAdjustments": [
    { "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL", "newSymbol": "ZEXA1" }
  ]
}
```

| 字段 | 类型 | 规则（400 `VALIDATION_ERROR`，`details[].field` 如 `optionAdjustments[0].newSymbol`） |
|------|------|------|
| `optionAdjustments` | array \| null | 可选；`null` / 不传 = `[]`。每个受影响持仓一项，用 到期日 + 行权价 + 类型 指明旧合约（标的 = 请求的 `symbol`）。最多 100 项：`期权调整最多 100 项` |
| `[].expirationDate` | string | 必填：`到期日不能为空`；格式不对 → 400 `BAD_REQUEST` |
| `[].strike` | string | 必填，> 0，最多 3 位小数：`行权价不能为空`、`行权价必须大于 0`、`行权价最多 3 位小数`、`行权价过大` |
| `[].optionType` | string | 必填：`请选择 Call 或 Put`；不是 `CALL` / `PUT` → 400 `BAD_REQUEST` |
| `[].newSymbol` | string | 规范化：去首尾空白、转大写。不传 / `null` / 空串 / 空白：`请填写 ZEXA 2027-01-15 5C 调整后的代码`（文案带旧合约），**试算和保存都是 400**；格式：`调整后代码只能包含字母和数字`、`调整后代码最多 10 个字符`；等于请求的 `symbol`：`调整后代码不能与标的相同`。试算要用默认值时**不要传该项**（整项省略），不要传空串（主会话确认 2026-12-08） |
| 同一旧合约出现两次 | | 报在后一项的 `expirationDate`：`同一合约只能填写一次` |

先做 FEAT-028 自身的字段校验和本表的校验（一起列出），都通过后再检查 R1 / R2。

---

## 拆股明细对象新增 `options[]`

`options[]` 出现在：试算响应、`SPLIT` 股票记录的 `split` 字段（`GET /api/stock-splits/{id}`、`POST /api/stock-splits` 的 201、`/api/stock-trades/**`）。每个受影响持仓一项，按 到期日 → 行权价 → CALL 在 PUT 前 排序；没有受影响持仓时为 `[]`。

验收 1（场景 P 试算，时钟 2026-12-08 10:00；ZEXA 2027-01-15 5C 的 STO = 期权交易 #1）：

```json
{
  "kind": "REVERSE_SPLIT",
  "ratioOld": 8,
  "ratioNew": 1,
  "ratioLabel": "合股 8 : 1",
  "effectiveDate": "2026-12-07",
  "effectiveAt": "2026-12-07T14:30:00Z",
  "effectiveAtLocal": "2026-12-07T09:30:00",
  "sharesBefore": 100,
  "sharesAfter": 12,
  "costBefore": "1000.00",
  "costAfter": "960.00",
  "averageCostAfter": "80.0000",
  "fraction": {
    "fractionalShares": "0.5000",
    "cost": "40.00",
    "sourceLot": { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01" },
    "status": null, "cashTradeId": null, "cashAmount": null, "receivedDate": null, "realizedPnl": null
  },
  "lots": [
    { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01",
      "sharesBefore": 100, "costBefore": "1000.00", "sharesAfter": 12, "costAfter": "960.00", "costPerShareAfter": "80.0000", "fractionSource": true }
  ],
  "options": [
    {
      "symbol": "ZEXA",
      "expirationDate": "2027-01-15",
      "strike": "5",
      "optionType": "CALL",
      "contractLabel": "ZEXA 2027-01-15 5 C",
      "direction": "SHORT",
      "contracts": 1,
      "multiplier": 100,
      "openingNetTotal": "13.80",
      "averageNetPerContract": "13.80",
      "frozenCash": "0.00",
      "lots": [
        { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00",
          "contracts": 1, "netAmount": "13.80", "frozen": "0.00", "adjustedTradeId": null }
      ],
      "newSymbol": "ZEXA1",
      "newSymbolDefault": "ZEXA1",
      "newSymbolProblem": null,
      "newContractLabel": "ZEXA1 2027-01-15 5 C",
      "deliverableSymbol": "ZEXA",
      "deliverableSharesPerContract": 12,
      "deliverableCashPerContract": null,
      "coveredShares": 12,
      "adjustedContractId": null,
      "removeTradeId": null
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `symbol` / `expirationDate` / `strike` / `optionType` / `contractLabel` | | 旧合约（`strike` 去尾零） |
| `direction` | string | `LONG` / `SHORT` |
| `contracts` / `multiplier` | number | 拆股时点的持仓张数、multiplier |
| `openingNetTotal` | string | 结转的剩余开仓净额之和，按现金方向带符号（空头 +、多头 −，同 FEAT-003） |
| `averageNetPerContract` | string | 每张平均开仓净额 = `openingNetTotal ÷ contracts`，HALF_UP 到 2 位，带同样的符号（试算和已保存都有；前端要求，主会话确认 2026-12-08） |
| `frozenCash` | string | 结转的剩余冻结之和（空头 put 才非 0） |
| `lots[]` | array | 旧持仓拆股时点的剩余批次，FIFO：`tradeId`（原开仓 id）、`action`、`tradedAt` / `tradedAtLocal`、`contracts`（剩余张数）、`netAmount`（剩余开仓净额，正数）、`frozen`（剩余冻结）、`adjustedTradeId`（已保存时为结转生成的 `SPLIT_OPEN` id；试算为 `null`） |
| `newSymbol` | string \| null | 试算：请求中该合约的 `newSymbol`，没给时为 `newSymbolDefault`。已保存：保存的新代码 |
| `newSymbolDefault` | string \| null | 预填值 `symbol + "1"`；超过 10 个字符时为 `null` |
| `newSymbolProblem` | string \| null | **仅试算**：`newSymbol` 的问题（见「保存的检查」第 5 步的文案，如 `ZEXA1 2027-01-15 5C 已存在`）；没有问题时为 `null`。已保存为 `null`。试算不会因为新代码的问题而失败 |
| `newContractLabel` | string \| null | 调整后合约的 `contractLabel`；`newSymbol` 为 `null` 时为 `null` |
| `deliverableSymbol` / `deliverableSharesPerContract` / `deliverableCashPerContract` | | 调整后合约的三个属性；`deliverableCashPerContract` 试算恒为 `null`，已保存时为当前值 |
| `coveredShares` | number \| null | 空头 call：调整后占用交割标的的股数 = `deliverableSharesPerContract × contracts`；其它为 `null` |
| `adjustedContractId` / `removeTradeId` | number \| null | 已保存：调整后合约 id、`SPLIT_REMOVE` 记录 id；试算为 `null` |

---

## Endpoints

### `POST /api/stock-splits/preview`（FEAT-028，修订）

请求可带 `optionAdjustments`（见上）。检查顺序同 FEAT-028，**删除 R6**。另外：

- 请求的字段校验失败 → 400。
- 「保存的检查」第 3 步（受影响合约在拆股时点之后还有记录）→ 422，同保存。
- 第 4、5 步（缺新代码、给了不受影响的合约、新代码已存在）在试算中**不报错**：
  - 缺新代码 → `newSymbol` 用默认值；
  - 新代码问题写在该项的 `newSymbolProblem`；
  - 不受影响的合约 → 忽略。
- 第 6 步的覆盖重放（E3）在试算中照常报错，新代码按 `newSymbol` 计算，不影响覆盖。

响应 `200 OK`：拆股明细对象（含 `options[]`），不产生记录。

### `POST /api/stock-splits`（FEAT-028，修订）

#### 保存的检查

任一失败整笔拒绝，什么都不写。按顺序：

1. 字段 400（含 `optionAdjustments`）→ R1、R2 → R4 → R7（更晚的拆股）→ R3 → N > 10,000,000（同 FEAT-028）。
2. ~~R6 `STOCK_SPLIT_OPEN_OPTIONS`~~：**FEAT-062 起不再检查**。
3. **受影响合约在拆股时点之后还有记录**：拆股时点之后该合约还有任何记录（平仓、作废、指派、行权、开仓）时，旧合约会在拆股时点被移除，这些记录就不成立。
   - 422 `STOCK_SPLIT_LATER_OPTION_RECORDS`：`记录合股（8 : 1）会在 2026-12-07 09:30 把 ZEXA 2027-01-15 5C 移到调整后合约，但该合约之后还有记录（2026-12-07 10:00 BTC 1 张），请先删除这些记录`。
   - 动作写 `记录合股（8 : 1）` / `记录拆股（1 : 2）`；只列第一个这样的合约（按 到期日 → 行权价 → C 在 P 前）和它在拆股时点后的第一笔记录。
   - 记录写法：`<时间> <动作显示名> <张数> 张`，动作显示名同 `TradeAction.displayName`（`BTC`、`到期作废`、`被指派`、`行权`……）。
4. **每个受影响持仓都要有新代码**：
   - 有受影响持仓没有对应的 `optionAdjustments` 项 → 422 `STOCK_SPLIT_OPTION_SYMBOL_REQUIRED`：`请填写 ZEXA 2027-01-15 5C 调整后的代码`（第一个缺的）。
   - 某项指向的合约在拆股时点没有未平持仓 → 422 `STOCK_SPLIT_OPTION_ADJUSTMENT_INVALID`：`ZEXA 2027-02-19 6C 在 2026-12-07 09:30 没有未平持仓，不需要填写调整后代码`。
5. **新代码已存在**（规则 2）：该账户已有 新代码 + 到期日 + 行权价 + 类型 的期权记录 → 422 `STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS`：`ZEXA1 2027-01-15 5C 已存在`。
6. **之后的记录按调整后重放**（FEAT-028 第 7 步）：持股（Q15）→ 所扣批次（FEAT-054）→ 覆盖 E3（FEAT-039），沿用原 code 和 `记录合股（8 : 1）后…` 文案。覆盖按调整后合约的交割股数计算。

现金不受影响，不检查。

#### 成功

`201 Created`：`SPLIT` 股票记录的表示，`split.options[]` 已保存（`adjustedContractId`、`removeTradeId`、`lots[].adjustedTradeId` 有值）。同一事务内为每个受影响持仓：

- 写一条 `SPLIT_REMOVE`（旧合约，时间 = 拆股时点）；
- 每个剩余批次写一条 `SPLIT_OPEN`（调整后合约，时间 = 拆股时点，按原 FIFO 顺序）；
- 写一条调整后合约记录。

不写审计（同 FEAT-028 保存）。

验收 2（场景 P；拆股 = 股票记录 #2；`SPLIT_REMOVE` = 期权交易 #2，`SPLIT_OPEN` = #3，调整后合约 #1）：`split.options[0]` 为

```json
{
  "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
  "contractLabel": "ZEXA 2027-01-15 5 C", "direction": "SHORT", "contracts": 1, "multiplier": 100,
  "openingNetTotal": "13.80", "frozenCash": "0.00",
  "lots": [
    { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00",
      "contracts": 1, "netAmount": "13.80", "frozen": "0.00", "adjustedTradeId": 3 }
  ],
  "newSymbol": "ZEXA1", "newSymbolDefault": "ZEXA1", "newSymbolProblem": null,
  "newContractLabel": "ZEXA1 2027-01-15 5 C",
  "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 12, "deliverableCashPerContract": null,
  "coveredShares": 12, "adjustedContractId": 1, "removeTradeId": 2
}
```

之后：
- 股票持仓：ZEXA 12 股、`totalCost` `"960.00"`、`coveredShares` 12、`availableShares` 0。
- 期权持仓：没有 ZEXA 5C；有 ZEXA1 2027-01-15 5C 空头 1 张（见下方「`GET /api/option-positions`」）。
- 期权交易列表：多出 #2 `SPLIT_REMOVE`（`realizedPnl` `"0.00"`）和 #3 `SPLIT_OPEN`。
- 期权已实现汇总不变（笔数、金额）；现金汇总不变。

验收 7（账户 4）：5P 空头、3P 多头各一条 `SPLIT_REMOVE`，各一条 `SPLIT_OPEN`：
- 5P：`netAmount` `"20.00"`，冻结 `"500.00"`；
- 3P：`netAmount` `"8.00"`，方向 `LONG`。

现金汇总 `1012.00 / 500.00 / 512.00` 不变。

### `DELETE /api/stock-splits/{id}`（FEAT-028，修订）

检查顺序：

1. 404
2. R8
3. R9
4. **调整后合约已被使用**：该拆股的任一调整后合约，除结转的 `SPLIT_OPEN` 外还有其它记录（平仓、到期作废）→ 422 `STOCK_SPLIT_ADJUSTED_OPTION_USED`，文案：
   - 到期作废：`请先删除 ZEXA1 2027-01-15 5C 的到期作废`；
   - 平仓：`请先删除 ZEXA1 2027-01-15 5C 的平仓（2026-12-10 10:00 BTC 1 张）`。

   只列第一个合约（按 到期日 → 行权价 → C 在 P 前）的最早一笔。修改过交割现金不影响删除。
5. **恢复旧持仓后的重放**：旧合约恢复后，它在拆股时点之后的已有记录（例如拆股后用同一旧合约新开的仓）按 FEAT-001 / 004 / 051 重放。不成立 → 沿用原 code（`POSITION_DIRECTION_CONFLICT`、`MULTIPLIER_MISMATCH`、`CLOSE_LOTS_INVALID` 等），文案动作为 `删除合股（8 : 1）后…`。
6. 覆盖 E3（FEAT-028 已有，按恢复后的合约计算）。

成功 `204`：拆股记录、待入账零股、所有 `SPLIT_REMOVE` / `SPLIT_OPEN`、调整后合约（含交割现金）一并删除，旧持仓按原批次恢复（重放即恢复）。审计（`DELETE`，`objectType` `STOCK_TRADE`）的 `before` 新增 `options`：

```json
[ { "contractLabel": "ZEXA 2027-01-15 5 C", "direction": "SHORT", "contracts": 1, "newContractLabel": "ZEXA1 2027-01-15 5 C",
    "deliverableSharesPerContract": 12, "deliverableCashPerContract": null } ]
```

没有受影响期权时 `options` 为 `[]`。

验收 9：删除合股后，ZEXA 100 股；ZEXA 5C 空头 1 张（批次 #1，开仓净额 13.80，`requiredShares` 100）；交易 #2、#3 和 ZEXA1 消失。

### `PUT /api/adjusted-contracts/deliverable-cash`（新，规则 4）

设置、修改或清空一个调整后合约的每张交割现金。合约用 代码 + 到期日 + 行权价 + 类型 指定（FEAT-060 MCP 也用这个接口）。

```json
{ "symbol": "ZEXA1", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL", "deliverableCashPerContract": "22.50" }
```

| 字段 | 规则（400 `VALIDATION_ERROR`） |
|------|------|
| `symbol` | 必填，规范化同 FEAT-001：`标的不能为空`、`标的只能包含字母、数字和点`、`标的最多 10 个字符` |
| `expirationDate` | 必填：`到期日不能为空`；格式不对 → 400 `BAD_REQUEST` |
| `strike` | 必填：`行权价不能为空`、`行权价必须大于 0`、`行权价最多 3 位小数`、`行权价过大` |
| `optionType` | 必填：`请选择 Call 或 Put` |
| `deliverableCashPerContract` | **必须出现**（不传该字段 → `请填写每张交割现金`）。值为 `null` = 清空（回到"未定"）；否则 ≥ 0.00、最多 2 位小数、≤ `9999999999999.99`：`每张交割现金不能为负数`、`每张交割现金最多 2 位小数`、`每张交割现金过大`。不是数字 → 400 `BAD_REQUEST` |

检查顺序：

1. 字段 400；
2. 该账户没有这个调整后合约 → 422 `ADJUSTED_CONTRACT_NOT_FOUND`：`该账户没有调整后合约 ZEXA1 2027-01-15 5C`。普通合约同样返回此错误。

已平仓、已作废的调整后合约也可以设置（不影响任何数字）。与当前值相同 → 200，不写审计；不同 → 保存，并写一条审计。不检查现金、覆盖、锁定。

响应 `200 OK`：调整后合约对象。验收 5（调整后合约 #1）：

```json
{
  "id": 1,
  "accountId": 2,
  "accountName": "账户2",
  "symbol": "ZEXA1",
  "expirationDate": "2027-01-15",
  "strike": "5",
  "optionType": "CALL",
  "contractLabel": "ZEXA1 2027-01-15 5 C",
  "multiplier": 100,
  "originalContractLabel": "ZEXA 2027-01-15 5 C",
  "splitTradeId": 2,
  "splitRatioLabel": "合股 8 : 1",
  "splitEffectiveDate": "2026-12-07",
  "deliverableSymbol": "ZEXA",
  "deliverableSharesPerContract": 12,
  "deliverableCashPerContract": "22.50",
  "deliverableCashPending": false,
  "adjustmentLabel": "调整后（每张 12 股 + 现金 22.50）",
  "hasAuditLog": true
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | number | 调整后合约 id（= 持仓行 `adjustedContractId`、审计 `objectId`） |
| `symbol` … `multiplier` | | 调整后合约（`strike` 去尾零） |
| `originalContractLabel` | string | 旧合约 |
| `splitTradeId` / `splitRatioLabel` / `splitEffectiveDate` | | 所属拆股记录 |
| `deliverableSymbol` / `deliverableSharesPerContract` / `deliverableCashPerContract` | | 三个属性；`deliverableCashPerContract` 为 `null` 表示未定 |
| `deliverableCashPending` | boolean | `deliverableCashPerContract` 为 `null` |
| `adjustmentLabel` | string | 见「显示格式」 |
| `hasAuditLog` | boolean | 有过交割现金修改的审计 |

审计（`GET /api/audit-log`）：
- `operation` `UPDATE`、`objectType` `ADJUSTED_CONTRACT`、`objectId` = 调整后合约 id；`summary` `调整后合约 ZEXA1 2027-01-15 5C（合股 8 : 1）`。
- `before` / `after`：`{ "id", "symbol", "expirationDate", "strike", "optionType", "contractLabel", "deliverableSymbol", "deliverableSharesPerContract", "deliverableCashPerContract" }`。
- `changes`：`[{ "field": "deliverableCashPerContract", "label": "每张交割现金", "before": "—", "after": "22.50", "text": "每张交割现金：— → 22.50" }]`。空值按 FEAT-005 约定显示 `—`。
- `sideEffects` `[]`。
- `objectType=ADJUSTED_CONTRACT&objectId=1` 可筛选。

---

## 期权交易表示（`/api/option-trades/**`，修订）

新字段（所有返回期权交易表示的接口，单账户与 `ALL` 都有）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `action` | string | 新取值 `SPLIT_REMOVE`（拆股移除）、`SPLIT_OPEN`（拆股调整开仓） |
| `splitTradeId` | number \| null | `SPLIT_*`：所属拆股股票记录 id；其它 `null` |
| `splitDirection` | string \| null | `SPLIT_*`：被移除 / 结转的持仓方向 `LONG` / `SHORT`；其它 `null` |
| `carriedFrom` | object \| null | `SPLIT_OPEN`：原开仓批次 `{ "tradeId", "action", "tradedAt", "tradedAtLocal" }`；其它 `null` |
| `adjustedContract` | object \| null | `SPLIT_*` 以及调整后合约上的所有记录：`{ "id", "symbol", "contractLabel", "originalContractLabel", "splitRatioLabel", "splitEffectiveDate" }`；普通合约 `null` |
| `deliverableSymbol` | string | 交割标的；普通合约 = `symbol`；`SPLIT_REMOVE` 是旧合约上的记录，= `symbol` |

`SPLIT_REMOVE` 与 `SPLIT_OPEN` 的已有字段：

| 字段 | `SPLIT_REMOVE` | `SPLIT_OPEN` |
|------|------|------|
| 合约字段 | 旧合约 | 调整后合约 |
| `contracts` | 移除的张数（持仓张数） | 该批结转张数 |
| `multiplier` | 旧合约的 | 同 |
| `netAmount` | `"0.00"` | 结转的开仓净额（正数） |
| `tradedAt` / `tradedAtLocal` | 拆股时点 | 拆股时点（原开仓时间见 `carriedFrom`） |
| `cashChange` / `frozenChange` | `"0.00"` / `"0.00"` | `"0.00"` / `"0.00"` |
| `ledgerEntryId` | `null` | `null` |
| `coveredLots` | 被移除的批次（格式同 FEAT-004，`action` / `tradedAt` 为原批次的） | `null` |
| `realizedPnl` | `"0.00"` | `null` |
| `hasAuditLog` | `false` | `false` |
| `note` | `null` | `null` |

示例（验收 2，#3）：
```json
{
  "accountId": 2, "accountName": "账户2", "id": 3,
  "symbol": "ZEXA1", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
  "action": "SPLIT_OPEN", "contracts": 1, "multiplier": 100, "netAmount": "13.80",
  "tradedAt": "2026-12-07T14:30:00Z", "tradedAtLocal": "2026-12-07T09:30:00",
  "cashChange": "0.00", "frozenChange": "0.00", "contractLabel": "ZEXA1 2027-01-15 5 C", "note": null,
  "ledgerEntryId": null, "createdAt": "2026-12-08T15:00:00Z", "coveredLots": null, "realizedPnl": null,
  "hasAuditLog": false, "expiredDirection": null, "assignment": null, "exercise": null,
  "splitTradeId": 2, "splitDirection": "SHORT",
  "carriedFrom": { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00" },
  "adjustedContract": { "id": 1, "symbol": "ZEXA1", "contractLabel": "ZEXA1 2027-01-15 5 C", "originalContractLabel": "ZEXA 2027-01-15 5 C",
                        "splitRatioLabel": "合股 8 : 1", "splitEffectiveDate": "2026-12-07" },
  "deliverableSymbol": "ZEXA"
}
```

#2 `SPLIT_REMOVE`：
- 合约字段为 `ZEXA 2027-01-15 5 C`，`contracts` 1，`netAmount` `"0.00"`，`realizedPnl` `"0.00"`；
- `coveredLots` `[{ "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00", "contracts": 1, "netAmount": "13.80", "frozen": "0.00", "carriedFrom": null }]`；
- `adjustedContract` 同上，`deliverableSymbol` `"ZEXA"`。

**批次对象的 `carriedFrom`**：FEAT-004 `coveredLots[]`、FEAT-051 平仓所选批次（`close-lot-choices` 的 `lots[]`）、持仓 `lots[]` 都新增 `carriedFrom`（`{ "tradeId", "action" }` 或 `null`）。批次是 `SPLIT_OPEN` 时：
- `tradeId` = `SPLIT_OPEN` 的 id（`lotTradeIds` 用它）；
- `action` = `"SPLIT_OPEN"`；
- `tradedAt` / `tradedAtLocal` = **原开仓时间**（规则 3）；
- `carriedFrom` = 原开仓的 `tradeId` / `action`。

### `GET /api/option-trades`（FEAT-002，修订）
- `action` 筛选新增 `SPLIT_REMOVE`、`SPLIT_OPEN`。非法值的文案在已有取值列表后加上这两个。
- `symbol` 筛选：与记录的 `symbol` **或** `deliverableSymbol` 相等即匹配。
- 排序不变：同一时间 id 大的在上，所以同一拆股的 `SPLIT_OPEN` 在 `SPLIT_REMOVE` 之上。

---

## 对期权写操作的影响

检查都在账户锁之后。下面的 R7 位置是"字段 400 之后、原有业务检查之前"；修改时还在 404、来源检查之后。

| 操作 | 新规则 |
|------|--------|
| `PUT` / `DELETE /api/option-trades/{id}` 对 `SPLIT_REMOVE` / `SPLIT_OPEN` | 422 `OPTION_TRADE_FROM_SPLIT`：`该记录由拆股 / 合股生成，请删除对应的拆股 / 合股记录`（404 之后、其它检查之前） |
| 所有期权写操作（开仓、平仓、修改、删除、作废、批量作废、被指派、行权、调整到期日） | **R7 期权**：记录的 `deliverableSymbol` 有拆股，且本笔时间（修改时为原时间或新时间）≤ 最近一次拆股的 `effectiveAt` → 422 `STOCK_SPLIT_LOCKED`：`ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 期权记录；如需更正，请先删除该记录`。作废的时间 = 到期日 16:00，被指派 / 行权的时间 = 所填日期 16:00（FEAT-028 已有的股票 R7 文案不变；同时命中时先报期权文案） |
| `POST /api/option-trades/assignments`、`/exercises` 对调整后合约 | 422 `OPTION_ADJUSTED_NOT_DELIVERABLE`：`ZEXA1 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权`（字段 400 之后、合约检查之前） |
| `POST /api/option-trades`（BTO / STO）在调整后合约（同代码 + 到期日 + 行权价 + 类型）上 | 422 `OPTION_ADJUSTED_CONTRACT_OPEN`：`ZEXA1 2027-01-15 5C 是拆股 / 合股调整后的合约，不能新开仓`（同代码的其它合约是普通合约，照常） |
| `POST /api/option-trades/expiration-adjustments` 对调整后合约 | 422 `OPTION_ADJUSTED_NOT_DELIVERABLE`：`ZEXA1 是拆股 / 合股调整后的合约，暂不支持调整到期日`；持仓行 `expirationAdjustable` 为 `false` |
| 平仓 / 作废调整后合约 | 照常（FEAT-004 / 012 / 015 / 051），已实现 = 结转的开仓净额 ± 平仓净额，作废释放结转的冻结 |
| ~~R6 `STOCK_SPLIT_OPEN_OPTIONS`（FEAT-028 对期权写操作的检查）~~ | **FEAT-062 起取消**（拆股时点之前的期权记录已被 R7 锁定，之后的记录不影响拆股时点） |

覆盖检查（FEAT-039）：调整后空头 call 的需要股数 = 每张交割股数 × 张数，占用交割标的的持股。

验收 3：已记 8 : 1 后：
- 卖出 ZEXA 1 股 → `COVERAGE_INSUFFICIENT`；
- STO ZEXA 2027-01-15 10C 1 张 → `COVERAGE_INSUFFICIENT`（E1：`需要 100 股 ZEXA，可用 0 股（持有 12 股，其中 12 股已覆盖其它 call）`）。

验收 6：
- BTC ZEXA1 5C 1 张、实付 5.00 → `realizedPnl` `"8.80"`，ZEXA `availableShares` 12。
- 时钟 2027-01-15 17:30 作废 → `realizedPnl` `"13.80"`。
- 被指派 → `OPTION_ADJUSTED_NOT_DELIVERABLE`。

---

## `GET /api/option-positions`（修订，含 `ALL`）

行新增字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `adjusted` | boolean | 是否调整后合约 |
| `adjustedContractId` | number \| null | 调整后合约 id；普通合约 `null` |
| `deliverableSymbol` | string | 交割标的（普通合约 = `symbol`）。**FEAT-021 按标的分组改用此字段** |
| `deliverableSharesPerContract` | number | 每张交割股数（普通合约 = `multiplier`） |
| `deliverableCashPerContract` | string \| null | 每张交割现金；普通合约、未定时 `null` |
| `deliverableCashPending` | boolean | 调整后合约且交割现金为 `null` |
| `adjustmentLabel` | string \| null | 如 `调整后（每张 12 股 + 现金）`；普通合约 `null` |
| `splitTradeId` / `splitRatioLabel` / `splitEffectiveDate` | | 调整后合约所属拆股；普通合约 `null` |
| `valuationSource` | string \| null | `QUOTE` / `MANUAL_MARK` / `DELIVERABLE`（见「估值」）；`unrealizedStatus ≠ OK` 时 `null` |
| `valuationLabel` | string \| null | `按交割物估值` / `按交割物估值、交割现金未定` / `手动 mark`；普通合约恒 `null` |
| `deliverableValuePerContract` | string \| null | `DELIVERABLE` 时每张价值（HALF_UP 2 位，非负）；其它 `null` |

调整后合约行的已有字段：

- `symbol` = 新代码。排序规则不变（按 `symbol`）。
- `underlyingQuote`：**交割标的**的标的行情对象（FEAT-016 格式，`symbol` 为交割标的）。
- `optionQuote`：没有自动报价。`bid` / `ask` / `automaticMark` / `markBasis` / `source` / `quoteTime` 为 `null`，`contractStatus` `NEVER_QUOTED`，`contractStatusLabel` `null`，`fetchFailed` `false`，`lastSuccessAt` `null`，`staleLabel` `null`。`mark` = 手动 mark 或 `null`；`manual` 等字段照常。
- `marketValue` / `unrealizedPnl` / `unrealizedPnlPercent` / `unrealizedStatus` / `unrealizedLabel`：按「估值」计算；`NO_QUOTE` 的标签仍为 `无报价`。
- `greeks`：`status` 新取值 `NOT_APPLICABLE`，`label` `"—"`，数值、`ivPercent`、`source`、`quoteTime`、`manualMarkNote` 都为 `null`。
- `assignable` / `exercisable` `false`，`assignChoices` / `exerciseChoices` `[]`，`assignmentDateMax` / `assignmentDateDefault` / `exerciseDateMax` / `exerciseDateDefault` `null`；`expirationAdjustable` `false`。
- 空头 call 的覆盖字段（FEAT-039 / 041）：
  - `underlyingShares` = 交割标的当前持股；
  - `lots[].requiredShares` = 每张交割股数 × 剩余张数；
  - `coveredShares` 等按此计算。
- `lots[]`：`action` `SPLIT_OPEN`；`tradedAt` / `tradedAtLocal` 为原开仓时间；`carriedFrom` 为原开仓的 `{ "tradeId", "action" }`；`originalNetAmount` / `originalContracts` / `originalFrozen` = 结转时的值。FIFO 顺序 = 结转顺序。

普通合约行：新字段取默认值（`adjusted` `false`、`deliverableSymbol` = `symbol` 等），`valuationSource` 有值，其它行为不变。

验收 4（已记 8 : 1，ZEXA 现价 40.00；`…` 为不变的已有字段）：

```json
{
  "accountId": 2, "accountName": "账户2",
  "symbol": "ZEXA1", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
  "contractLabel": "ZEXA1 2027-01-15 5 C", "direction": "SHORT", "contracts": 1, "multiplier": 100,
  "openingNetTotal": "13.80", "averageNetPerContract": "13.80", "frozenCash": "0.00",
  "lotCount": 1,
  "lots": [
    { "tradeId": 3, "action": "SPLIT_OPEN", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00",
      "originalContracts": 1, "remainingContracts": 1, "originalNetAmount": "13.80", "remainingNetAmount": "13.80",
      "originalFrozen": "0.00", "remainingFrozen": "0.00", "note": null,
      "coverage": "CHECKED", "requiredShares": 12, "shortfallAt": null, "shortfallAtLocal": null, "shortfallHeldShares": null,
      "marketValue": "0.00", "unrealizedPnl": "13.80", "unrealizedPnlPercent": "100.00",
      "unrealizedStatus": "OK", "unrealizedLabel": null, "closeDefault": true,
      "carriedFrom": { "tradeId": 1, "action": "STO" } }
  ],
  "assignable": false, "assignChoices": [], "exercisable": false, "exerciseChoices": [], "expirationAdjustable": false,
  "underlyingShares": 12, "coveredShares": 12,
  "underlyingQuote": { "symbol": "ZEXA", "price": "40.00", "…": "…" },
  "optionQuote": { "bid": null, "ask": null, "mark": null, "automaticMark": null, "markBasis": null, "source": null,
                   "quoteTime": null, "quoteTimeLocal": null, "contractStatus": "NEVER_QUOTED", "contractStatusLabel": null,
                   "manual": false, "manualEnteredAt": null, "manualEnteredAtLocal": null,
                   "fetchFailed": false, "lastSuccessAt": null, "lastSuccessAtLocal": null, "staleLabel": null },
  "marketValue": "0.00", "unrealizedPnl": "13.80", "unrealizedPnlPercent": "100.00",
  "unrealizedStatus": "OK", "unrealizedLabel": null,
  "greeks": { "status": "NOT_APPLICABLE", "label": "—", "source": null, "ivPercent": null,
              "deltaPerContract": null, "deltaPosition": null, "gammaPerContract": null, "gammaPosition": null,
              "thetaPerContract": null, "thetaPosition": null, "vegaPerContract": null, "vegaPosition": null,
              "quoteTime": null, "quoteTimeLocal": null, "manualMarkNote": null },
  "adjusted": true, "adjustedContractId": 1,
  "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 12, "deliverableCashPerContract": null,
  "deliverableCashPending": true, "adjustmentLabel": "调整后（每张 12 股 + 现金）",
  "splitTradeId": 2, "splitRatioLabel": "合股 8 : 1", "splitEffectiveDate": "2026-12-07",
  "valuationSource": "DELIVERABLE", "valuationLabel": "按交割物估值、交割现金未定",
  "deliverableValuePerContract": "0.00",
  "…": "其它字段同 FEAT-003 / 009 / 012 / 039 / 042"
}
```

更多数字：

| 情况 | 每张价值 | `marketValue` | `unrealizedPnl` | `valuationLabel` |
|------|------|------|------|------|
| 验收 4，现价 45.00 | `"40.00"` | `"-40.00"` | `"-26.20"` | `按交割物估值、交割现金未定` |
| 验收 4，ZEXA 无报价 | — | `null` | `null`（`NO_QUOTE`，`无报价`） | `null` |
| 验收 5，现价 40.00，交割现金 22.50 | `"2.50"` | `"-2.50"` | `"11.30"`（`deliverableCashPending` `false`） | `按交割物估值` |
| 验收 5，再设手动 mark 0.10 | — | `"-10.00"` | `"3.80"` | `手动 mark` |
| 验收 5，清除 mark | `"2.50"` | `"-2.50"` | `"11.30"` | `按交割物估值` |
| 验收 7，5P 空头，现价 40.00 | `"20.00"` | `"-20.00"` | `"0.00"` | `按交割物估值、交割现金未定` |
| 验收 7，3P 多头，现价 40.00 | `"0.00"` | `"0.00"` | `"-8.00"` | `按交割物估值、交割现金未定` |

验收 8（1 : 2）：`deliverableSharesPerContract` 200、`lots[0].requiredShares` 200；ZEXA 200 股，`coveredShares` 200。

---

## 对其它已有接口的影响

- **`GET /api/stock-positions`（FEAT-011 / 039）**：`coveredShares` 计入以该股票为交割标的的调整后空头 call 的需要股数，`availableShares` 相应减少。验收 2：ZEXA `coveredShares` 12、`availableShares` 0。
- **`GET /api/closed-trades`（FEAT-006 / 040）**：
  - `SPLIT_REMOVE` 不出现；`SPLIT_OPEN` 不是已实现记录。
  - 调整后合约的平仓 / 作废照常出现，`symbol` 为新代码。
  - 期权行新增 `deliverableSymbol`（股票行为 `null`）；`coveredLots[]` 新增 `carriedFrom`。
  - `symbol` 筛选匹配 `symbol` 或 `deliverableSymbol`（与 `pnl-summary.bySymbol` 的跳转一致）。
- **`GET /api/pnl-summary` / `GET /api/dashboard`（FEAT-008）**：
  - `bySymbol` 按 `deliverableSymbol` 归属，所以 ZEXA1 的平仓计入 ZEXA 行。
  - `SPLIT_*` 不计笔数、金额。
- **`GET /api/statistics`（FEAT-031）**：
  - 图 B 只算 BTO / STO / BTC / STC，所以 `SPLIT_OPEN` 不计权利金（不重复计算）。
  - 图 C 按 `deliverableSymbol`。
  - 图 D / E 不含 `SPLIT_REMOVE`；调整后合约的 BTC / STC 属于 `CLOSE`，EXP 属于 `EXPIRE`。
  - `/expiration-weeks` 包含调整后合约持仓。
- **`GET /api/positions/unrealized-summary`（FEAT-017）**：调整后合约行按其 `unrealizedStatus` 计入或计数，不另加字段。
- **`GET /api/positions/greeks-summary`（FEAT-019 / 047）**：
  - 调整后合约行归入 `deliverableSymbol` 的组（只有调整后合约、没有股票的交割标的也形成一组），不计入 Greeks，也不计入 `noQuoteCount` / `expiredPendingCount`。
  - 组与全组合新增 `adjustedCount`（number）。
  - `excludedLabel` 在原有内容后追加 `N 个调整后合约不算 Greeks`，用 `、` 连接，句尾仍为 `，未计入`。例：只有调整后合约时为 `1 个调整后合约不算 Greeks，未计入`；与无报价同时出现时为 `1 个持仓无报价、1 个调整后合约不算 Greeks，未计入`。
- **`GET /api/positions/underlying-summary`（FEAT-023 / 047）**：调整后合约行按 `deliverableSymbol` 归组（市值、未实现照 FEAT-017 `OK` 行），`realized` 来自按交割标的归属的 `bySymbol`。
- **FEAT-021（前端分组）**：期权行按 `deliverableSymbol` 分组，组内顺序仍为接口顺序。
- **`/api/market-data/**`（FEAT-016）**：
  - 跟踪标的 = 原规则 + 有未过期调整后合约持仓的 `deliverableSymbol`；
  - 跟踪合约不含调整后合约（不拉取、不存自动报价）；只有调整后合约用到的新代码不算跟踪标的。
  - `PUT /overrides/underlyings/{symbol}` 的"持有"判断：交割标的算持有。
  - `PUT /overrides/options` 可对调整后合约设置手动 mark：它不会出现在期权链里，所以手动 mark 一直保留到用户清除。
- **`GET /api/audit-log`（FEAT-005）**：`objectType` 筛选接受 `ADJUSTED_CONTRACT`（非法值文案加上它）。
- **现金（FEAT-007）**：无新流水来源。调整后空头 put 的冻结仍记在原开仓流水上，平仓 / 作废流水释放它；现金汇总、冻结合计在拆股前后不变。

---

## 错误码（新增）

| code | HTTP | 规则 | `message` 示例 |
|------|------|------|------|
| `STOCK_SPLIT_LATER_OPTION_RECORDS` | 422 | 保存第 3 步 | `记录合股（8 : 1）会在 2026-12-07 09:30 把 ZEXA 2027-01-15 5C 移到调整后合约，但该合约之后还有记录（2026-12-07 10:00 BTC 1 张），请先删除这些记录` |
| `STOCK_SPLIT_OPTION_SYMBOL_REQUIRED` | 422 | 规则 2 | `请填写 ZEXA 2027-01-15 5C 调整后的代码` |
| `STOCK_SPLIT_OPTION_ADJUSTMENT_INVALID` | 422 | 规则 2 | `ZEXA 2027-02-19 6C 在 2026-12-07 09:30 没有未平持仓，不需要填写调整后代码` |
| `STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS` | 422 | 规则 2 | `ZEXA1 2027-01-15 5C 已存在` |
| `STOCK_SPLIT_ADJUSTED_OPTION_USED` | 422 | 规则 10 | `请先删除 ZEXA1 2027-01-15 5C 的到期作废` |
| `OPTION_TRADE_FROM_SPLIT` | 422 | 规则 3 | `该记录由拆股 / 合股生成，请删除对应的拆股 / 合股记录` |
| `OPTION_ADJUSTED_NOT_DELIVERABLE` | 422 | 规则 8 | `ZEXA1 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权` |
| `OPTION_ADJUSTED_CONTRACT_OPEN` | 422 | 已确认做法 2 | `ZEXA1 2027-01-15 5C 是拆股 / 合股调整后的合约，不能新开仓` |
| `ADJUSTED_CONTRACT_NOT_FOUND` | 422 | — | `该账户没有调整后合约 ZEXA1 2027-01-15 5C` |
| `STOCK_SPLIT_LOCKED`（已有） | 422 | 规则 10 | 期权文案：`ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 期权记录；如需更正，请先删除该记录` |
| ~~`STOCK_SPLIT_OPEN_OPTIONS`~~ | 422 | FEAT-028 R6 | **FEAT-062 起不再返回** |

所有 422 的 `details` 为 `[]`。示例（验收 8，新代码为 ZEXA，400）：

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "status": 400,
  "path": "/api/stock-splits",
  "timestamp": "2026-12-08T15:00:00Z",
  "details": [ { "field": "optionAdjustments[0].newSymbol", "message": "调整后代码不能与标的相同" } ]
}
```

示例（MCP 验收 5，有受影响期权但没带 `optionAdjustments`）：

```json
{
  "code": "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED",
  "message": "请填写 ZEXA 2027-01-15 5C 调整后的代码",
  "status": 422,
  "path": "/api/stock-splits",
  "timestamp": "2026-12-08T15:00:00Z",
  "details": []
}
```

---

## 迁移（实现阶段可调整细节，不影响 API）

- **`V23__split_option_adjustment.sql`**（只新增，不改已有行）：
  - 新表 `option_contract_adjustment`：
    - `id`、`account_id`、`split_trade_id`（→ `stock_trade`，`ON DELETE CASCADE`）；
    - 旧合约 `symbol` / `expiration_date` / `strike` / `option_type`、`new_symbol`、`multiplier`；
    - `deliverable_symbol`、`deliverable_shares_per_contract`（≥ 0）、`deliverable_cash_per_contract`（可空，≥ 0）；
    - `has_audit_log`、`created_at`；
    - 唯一约束：(`account_id`, `new_symbol`, `expiration_date`, `strike`, `option_type`)。
    - 检查：`option_type` ∈ CALL / PUT、`multiplier` > 0、`new_symbol` ≠ `deliverable_symbol`；索引 (`split_trade_id`)、(`account_id`, `deliverable_symbol`)。
  - `option_trade`：
    - `action` 列加宽到 `VARCHAR(12)`，约束加 `SPLIT_REMOVE`、`SPLIT_OPEN`；
    - 新列 `split_trade_id`（所属拆股记录 id；**不建外键**：`stock_trade` 已有外键指向 `option_trade`，两表互指会形成外键环，测试用的 DatabaseResetService 会拒绝；建索引 `ix_option_trade_split`）、`split_direction`（`LONG` / `SHORT`）、`carried_from_trade_id`（→ `option_trade`）、`carried_opened_at`（原开仓时间）；不设 `adjustment_id`（按拆股 id + 旧合约查调整后合约）；
    - 约束：`SPLIT_*` 行必须有 `split_trade_id` 和 `split_direction`，其它行二者为空；`SPLIT_OPEN` 必须有 `carried_from_trade_id` 和 `carried_opened_at`，其它行二者为空；`coverage_status` 有值当且仅当 CALL 且（STO 或空头 `SPLIT_OPEN`）；
    - 净额约束：EXP / ASG / EXR / `SPLIT_REMOVE` = 0，其它（含 `SPLIT_OPEN`）> 0。
  - `audit_record` 的对象类型如有约束则加 `ADJUSTED_CONTRACT`。
- **普通合约不写这三个属性**（读取时默认），已有数据和数字不变；Q60：有待执行迁移时先备份。
- 测试用失败迁移 `V22__simulated_failure.sql` 已改名为 `V24__simulated_failure.sql`。
- QA 的"最新迁移"断言（Feat051 / Feat054 / Feat028 的迁移测试）需要按 V23 更新。

---

## 已知限制

- 调整后合约本身不会被之后的拆股再次调整（它的 `symbol` 是新代码）。同一标的第二次拆股时，以它为交割标的的调整后合约不移除、不结转，交割股数也不变；这种情况由以后的需求处理。
- **已过到期日、在拆股时点仍未处理的期权**也会被结转（规则 1）。它的作废时间（到期日 16:00）早于拆股时点，会被 R7 锁定，所以不能在调整后合约上记作废。处理办法：删除拆股，先记作废，再重新记拆股（需求边界"用户应先按券商记录到期结果"）。
- 交割现金只影响估值，不影响已实现、覆盖、现金。

---

## 已确认的做法（主会话确认 2026-12-08）

1. `SPLIT_REMOVE` 不是已实现记录：不进已平仓、不计盈亏汇总 / 统计笔数，只在期权交易列表显示（已实现 `"0.00"`）。
2. 在调整后合约（同代码 + 到期日 + 行权价 + 类型）上新开仓 → 拒绝；同代码的其它合约按普通合约处理。
3. 调整后合约不能调整到期日（FEAT-043）。
4. 系统没有存"开仓价"（只存含手续费的开仓净额）：验收按开仓净额核对（`averageNetPerContract` `"13.80"`，PM 改验收措辞）。
5. 拆股时点之后受影响合约还有记录 → 拒绝保存拆股（`STOCK_SPLIT_LATER_OPTION_RECORDS`）。
6. 设置交割现金用 代码 + 到期日 + 行权价 + 类型 指定合约（MCP 同用）；同值不写审计；`null` = 清空回"未定"。
7. 已过期未处理的期权结转后不能作废、调整后合约不被再次拆股调整：接受为已知限制。
8. 审计空值显示 `—`。
9. 实现阶段（前端提问）：拆股明细 `options[]` 新增 `averageNetPerContract`（试算和已保存都有）。
10. 实现阶段（前端提问）：`optionAdjustments[].newSymbol` 为空串 / 空白 / 不传时，试算和保存都返回 400（文案带旧合约）；试算想用默认新代码时整项不传。
