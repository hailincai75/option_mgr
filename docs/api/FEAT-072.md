# FEAT-072 MCP 查看交易、平仓、资金流水、按标的的盈亏和股息

需求：`docs/requirements/FEAT-072-mcp-records-ledger-dividends.md`。在 [FEAT-071](FEAT-071.md) 之后实现，**它的"共同规则"（账户、分页、参数、返回、失败、注解）全部适用，这里不重复**。只加 MCP 工具，后端不变：没有新端点、字段、错误码、迁移。标的、账户、金额均为虚构。

| 工具（22 → 26 个） | 每个账户调用的后端接口 | 分页在哪里做 |
|------|------|------|
| `list_trades` | `GET /api/option-trades` 或 `GET /api/stock-trades` | 后端 |
| `list_closed_trades` | `GET /api/closed-trades` | 后端 |
| `get_cash_ledger` | `GET /api/cash/summary` 和 `GET /api/cash/ledger`（逐页） | MCP |
| `get_pnl_by_symbol` | `GET /api/pnl-summary?range=&startDate=&endDate=` | 不分页 |

字段含义见 [FEAT-002](FEAT-002.md)、[FEAT-011](FEAT-011.md)、[FEAT-028](FEAT-028.md)、[FEAT-062](FEAT-062.md)、[FEAT-040](FEAT-040.md)、[FEAT-007](FEAT-007.md)、[FEAT-068](FEAT-068.md)、[FEAT-070](FEAT-070.md)。

---

## `list_trades`

| 参数 | 类型 | 说明 | 传给后端 |
|------|------|------|------|
| `kind` | 必填，`OPTION` / `STOCK` | 其它值或没传直接报错：`kind 必须是 OPTION（期权）或 STOCK（股票）` | 决定接口 |
| `accountId` | 整数，可选 | | 请求头 |
| `symbol` | 字符串，可选 | 期权也匹配交割标的：查 `ZEXA` 会带出 `ZEXA1` | `symbol` |
| `actions` | 非空字符串数组，可选 | 取值见下，区分大小写。空数组或空白元素直接报错：`actions 至少填一个类型，不要填空白` | 期权 `action`、股票 `type`，逗号连接 |
| `startDate` / `endDate` | 字符串，可选 | 美东日期，含两端，可只填一端 | 同名 |
| `expirationDate`、`strike`、`optionType` | 字符串，可选 | 只用于 `OPTION`。`optionType` 为 `CALL` / `PUT` | 同名 |
| `page` / `size` | | 默认 1 / 20 | 同名 |

- `STOCK` 带 `expirationDate`、`strike`、`optionType` 中任一个 → 直接报错，不发请求：`expirationDate、strike、optionType 只用于 kind: OPTION`。
- `actions` 的取值由后端校验，工具不用枚举，这样错误原因来自后端：

| `kind` | 取值 |
|------|------|
| `OPTION` | `STO`、`BTO` 开仓；`BTC`、`STC` 平仓；`EXP` 作废；`ASG` 被指派；`EXR` 行权；`SPLIT_REMOVE`、`SPLIT_OPEN` 拆股调整 |
| `STOCK` | `BUY`、`SELL`、`TRANSFER_IN` 转入；`ASSIGN_BUY`、`ASSIGN_SELL` 被指派；`EXERCISE_BUY`、`EXERCISE_SELL` 行权；`SPLIT` 拆股；`FRACTION_CASH` 零股现金 |

| 后端拒绝 | `code`（都是 400） | `details` |
|------|------|------|
| `actions: ["XYZ"]` | `BAD_REQUEST` | `field` 是后端的参数名 `action`（期权）或 `type`（股票）：`方向只能是 …` / `类型只能是 …` |
| 开始晚于结束 | `VALIDATION_ERROR` | `endDate`：`开始日期不能晚于结束日期` |
| 日期格式不对 | `BAD_REQUEST` | `日期格式不正确（YYYY-MM-DD）` |

次序同后端：成交时间倒序，同一时间后录入的在前。

顶层：`kind`、`page`、`size`、`accounts[]`。每个账户：`accountId`、`accountName`、`totalItems`、`remaining`、`message`、`trades[]`。

**`OPTION` 的每行**

| 字段 | 说明 |
|------|------|
| `id`、`tradedAtLocal`、`action` | 交易 id、美东时间、类型 |
| `contractLabel`、`symbol`、`expirationDate`、`strike`、`optionType`、`multiplier`、`contracts` | |
| `deliverableSymbol` | 调整后合约（`ZEXA1`）为 `ZEXA`；普通合约等于 `symbol` |
| `netAmount` | 净额，总是正数；`EXP`、`ASG`、`EXR`、`SPLIT_REMOVE` 为 `"0.00"`。`SPLIT_OPEN` 是原开仓结转来的同一笔权利金，不是新收付（`cashChange` `"0.00"`） |
| `cashChange` | 现金变动，带正负。`ASG` / `EXR` 是买入 / 卖出股票的现金 |
| `realizedPnl` | 开仓（含 `SPLIT_OPEN`）为 `null`；`SPLIT_REMOVE` 为 `"0.00"`，不是 `null` |
| `coveredLots` | 被平的批次：`tradeId`、`action`、`tradedAtLocal`、`contracts`、`netAmount`（按现金方向带正负）；开仓为 `null`。`SPLIT_REMOVE` 有值：被移除的批次 |
| `carriedFrom` | 只有 `SPLIT_OPEN` 有值：原开仓的 `tradeId`、`action`、`tradedAtLocal` |
| `note`、`hasAuditLog` | 备注、是否修改过 |

**`STOCK` 的每行**

| 字段 | 说明 |
|------|------|
| `id`、`tradedAtLocal`、`action` | `action` = 后端的 `type`（与参数 `actions` 同名同值）；这是唯一改名的字段 |
| `tradeDate` | 转入、拆股、零股现金有值 |
| `symbol`、`shares`、`fractionalShares` | 拆股两个都为 `null`；零股现金只有 `fractionalShares` |
| `amount`、`pricePerShare` | 总额（正数）和每股；转入是总成本。拆股为 `null` |
| `cashChange` | 转入、拆股、被指派 / 行权生成的记录为 `"0.00"`（现金在对应的期权记录上） |
| `realizedPnl`、`soldCost` | 卖出类和零股现金有值 |
| `lotMode`、`soldLots` | 卖出类有值：`tradeId`、`type`、`tradedAtLocal`、`shares`、`cost` |
| `assignmentTradeId`、`exerciseTradeId`、`splitTradeId` | 生成它的期权记录 / 拆股记录 id |
| `split` | 只有拆股有值：`ratioLabel`、`effectiveDate`、`sharesBefore`、`sharesAfter` |
| `note`、`hasAuditLog` | |

`SPLIT_REMOVE` 只是把旧合约移走，不是平仓，不出现在 `list_closed_trades`。

去掉：UTC 时间、`createdAt`、`ledgerEntryId`、`frozenChange`、`assignment` / `exercise` 明细、`expiredDirection`、`splitDirection`、`adjustedContract`、`editable` / `deletable`、拆股的批次和期权明细。

### 说明（description）
> 只读：按账户列出以前记录的交易，最近的在前。kind 必填：OPTION 期权（开仓、平仓、作废、被指派、行权、拆股调整）或 STOCK 股票（买入、卖出、转入、被指派 / 行权生成的记录、拆股、零股现金），两种分开查。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项。可按 symbol、actions（可多个）、startDate / endDate（可只填一端）筛选；expirationDate、strike、optionType 只用于 OPTION。查 ZEXA 会带出拆股调整后的 ZEXA1 合约。【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部，也不要自己把列表加起来当合计。【日期】都是美东；作废按到期日，被指派 / 行权按其日期。【金额】netAmount、amount 是正数的总额，cashChange 是带正负的现金变动。被指派 / 行权的现金记在期权记录上，生成的股票记录 cashChange 为 0.00，不要重复计算。SPLIT_OPEN 的 netAmount 是原开仓结转来的同一笔权利金，不是新收付，不要重复计算。开仓收付的权利金不是盈亏；盈亏看 realizedPnl，不含股息、利息、费用，开仓为 null，不是 0。hasAuditLog 为 true 表示修改过。【分工】现在持有什么、批次用 list_option_positions、list_stock_positions；每一笔平仓的结果用 list_closed_trades；任意时间范围和每个标的的盈亏、股息、费用用 get_pnl_by_symbol；当月 / 本季 / 今年的已实现用 get_period_pnl；展期的来龙去脉用 list_roll_chains；入金、出金、股息用 get_cash_ledger。【记错了】本 MCP 不能修改或删除，请用户到网页处理。本工具不连接券商、不下任何真实订单。

### 示例（验收 1，只列甲的第一行）
```json
{
  "kind": "OPTION", "page": 1, "size": 2,
  "accounts": [
    {
      "accountId": 1, "accountName": "甲账户", "totalItems": 4, "remaining": 2,
      "message": "还有 2 条没有列出，用 page: 2 继续查看",
      "trades": [
        {
          "id": 8, "tradedAtLocal": "2026-11-16T10:30:00", "action": "STO",
          "contractLabel": "IXQZ 2026-11-27 65 C", "symbol": "IXQZ", "expirationDate": "2026-11-27", "strike": "65",
          "optionType": "CALL", "multiplier": 100, "contracts": 1, "deliverableSymbol": "IXQZ",
          "netAmount": "84.35", "cashChange": "84.35", "realizedPnl": null, "coveredLots": null, "carriedFrom": null,
          "note": null, "hasAuditLog": false
        }
      ]
    }
  ]
}
```

---

## `list_closed_trades`

| 参数 | 类型 | 说明 |
|------|------|------|
| `accountId` | 整数，可选 | |
| `type` | `OPTION` / `STOCK`，可选 | 不传 = 都要。其它值直接报错：`type 只能是 OPTION 或 STOCK` |
| `symbol`、`startDate`、`endDate` | 字符串，可选 | 同 `list_trades`（期权也匹配交割标的），日期是平仓日期 |
| `page` / `size` | | 默认 1 / 20 |

不提供后端的 `expirationDate`、`strike`、`optionType`、`action` 筛选（它们会让股票记录全部不出现）；要按合约查用 `list_trades`。

次序同后端：时间倒序；同一时间股票在期权之前，再按后录入的在前。

每个账户：

| 字段 | 来源 |
|------|------|
| `accountId`、`accountName` | |
| `closedCount` | `filteredCount`，全部符合条件的笔数，不只是这一页 |
| `realizedPnlTotal` | `filteredRealizedPnlTotal`，同上；没有记录时 `"0.00"` |
| `totalItems`、`remaining`、`message` | `totalItems` 总是等于 `closedCount` |
| `trades[]` | 见下 |

`trades[]`：`type`（`OPTION` / `STOCK`）、`id`、`tradedAtLocal`、`action`、`symbol`、`contractLabel`、`deliverableSymbol`、`closedDirection`、`contracts`、`shares`、`fractionalShares`、`openingNetTotal`、`closeNetAmount`、`realizedPnl`、`note`。
- `action` 是平仓方式：期权 `BTC` / `STC` / `EXP` / `ASG` / `EXR`；股票 `SELL` / `ASSIGN_SELL` / `EXERCISE_SELL` / `FRACTION_CASH`。
- 期权行的 `shares`、`fractionalShares` 为 `null`；股票行的 `contractLabel`、`deliverableSymbol`、`closedDirection`、`contracts` 为 `null`。
- `openingNetTotal`、`closeNetAmount` 按现金方向带正负，相加 = `realizedPnl`。
- `type` + `id` 才能确定一行：期权和股票的 id 会相同。

去掉：批次、每张 / 每股的金额、合约分项、`multiplier`、关联记录 id、`hasAuditLog`、UTC 时间。

### 说明（description）
> 只读：按账户列出每一笔平仓的结果，最近的在前：期权的平仓（BTC / STC）、作废（EXP）、被指派（ASG）、行权（EXR），以及股票的卖出（SELL、ASSIGN_SELL、EXERCISE_SELL、FRACTION_CASH 零股现金）。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。可按 type、symbol、startDate / endDate（平仓日期，可只填一端）筛选；查 ZEXA 会带出拆股调整后的 ZEXA1 合约。【合计】closedCount、realizedPnlTotal 是全部符合条件的，不只是这一页；直接用它们，不要自己把列表加起来。【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部。【日期】都是美东；平仓和卖出按成交日，作废按到期日，被指派 / 行权按其日期。【盈亏】realizedPnl 已计入手续费，不含股息、利息、账户费用，也不含仍持有的持仓。openingNetTotal、closeNetAmount 按现金方向带正负。【笔数】一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用笔数算胜率。null 表示不适用，不是 0。【分工】包括开仓在内的所有记录用 list_trades；每个标的赚了多少、股息、费用用 get_pnl_by_symbol；当月 / 本季 / 今年的已实现合计用 get_period_pnl；某次展期的来龙去脉用 list_roll_chains。【记错了】本 MCP 不能修改或删除，请用户到网页处理。本工具不连接券商、不下任何真实订单。

### 示例（验收 4，`size: 1`，只列乙）
```json
{
  "accountId": 2, "accountName": "乙账户", "closedCount": 2, "realizedPnlTotal": "80.00",
  "totalItems": 2, "remaining": 1, "message": "还有 1 条没有列出，用 page: 2 继续查看",
  "trades": [
    {
      "type": "STOCK", "id": 3, "tradedAtLocal": "2026-11-18T10:00:00", "action": "SELL", "symbol": "QRTV",
      "contractLabel": null, "deliverableSymbol": null, "closedDirection": null, "contracts": null,
      "shares": 50, "fractionalShares": null,
      "openingNetTotal": "-2400.00", "closeNetAmount": "2450.00", "realizedPnl": "50.00", "note": null
    }
  ]
}
```

---

## `get_cash_ledger`

| 参数 | 类型 | 说明 |
|------|------|------|
| `accountId` | 整数，可选 | |
| `types` | 非空数组，可选 | `DEPOSIT`、`WITHDRAWAL`、`FEE`、`DIVIDEND`、`INTEREST`、`TRADE`。默认 = 除 `TRADE` 外的 5 个。其它值直接报错：`types 只能是 DEPOSIT、WITHDRAWAL、FEE、DIVIDEND、INTEREST、TRADE`；空数组：`types 至少填一个类型` |
| `startDate` / `endDate` | 字符串，可选 | 美东日期，含两端，可只填一端 |
| `page` / `size` | | 默认 1 / 20，指过滤后的结果 |

**日期由 MCP 校验**：后端的流水接口没有日期参数，格式错误不会被它拒绝，只会悄悄得到错的结果。不合法时直接报错，不发请求，文字与后端相同：`startDate：日期格式不正确（YYYY-MM-DD）`（含 2026-02-30 这样不存在的日期）、`开始日期不能晚于结束日期`。空白字符串等于没传。

**类型对应**：前 5 个与后端 `sourceType` 同名；**其它所有 `sourceType` 都算 `TRADE`**（现有 `OPTION_OPEN`、`OPTION_CLOSE`、`OPTION_EXPIRE`、`OPTION_ASSIGN`、`OPTION_EXERCISE`、`STOCK_BUY`、`STOCK_SELL`、`STOCK_FRACTION_CASH`）。以后后端加了不属于交易的类型，这里要同步。

每个账户：

| 字段 | 来源 |
|------|------|
| `accountId`、`accountName` | |
| `totalCash`、`frozenCash`、`availableCash` | `GET /api/cash/summary`，**现在的**现金，不随日期变化 |
| `totalItems`、`remaining`、`message` | 过滤后的条数 |
| `tradeRowCount` | 日期范围内没有列出的交易收付条数。只在 `types` 不含 `TRADE` 时有这个键 |
| `entries[]` | 见下，时间倒序，同一时间后录入的在前 |

`entries[]`：

| 字段 | 说明 |
|------|------|
| `id` | 后端的 `sourceId`。入金、出金、费用、股息、利息：资金记录 id，与 `record_cash_income` 返回的相同；交易：期权或股票交易 id，与 `list_trades` 的相同。**不是**后端流水行的 `id`（那个 id 别处用不到）。`sourceType` + `id` 才能确定一行 |
| `occurredAtLocal` | 美东时间 |
| `type` | 上面 6 个之一 |
| `sourceType` | 后端原值，`TRADE` 时可看出是哪种交易 |
| `symbol` | 只有股息可能有值；交易行为 `null`（标的在 `description`） |
| `amount` | 带正负；`OPTION_EXPIRE` 为 `"0.00"`（只释放冻结） |
| `balanceAfter` | 这一笔之后该账户的总现金，计入了没有列出的行 |
| `description` | 交易行的系统说明；资金记录为 `null` |
| `note` | 后端的 `remark` |

去掉：流水行 `id`、`frozenChange`、`hasAuditLog`、UTC 时间。

### 逐页读流水
- 每个账户先并发发出 `cash/summary` 和流水第 1 页；流水以后的页**按顺序**一页一页读（要看上一页才知道是否该停）。各账户之间并发。
- 固定 `size=100`（后端上限），与工具参数 `size` 无关。没有页数上限。
- 停止：读到最后一页（`page` ≥ `totalPages`，或该页为空）；或有 `startDate` 且该页最后一行的日期早于它。`endDate` 只用来跳过行，不能提前停。
- 过滤和截页都在读完之后做。只要给定 `startDate`，请求数就只取决于范围之后的流水；没有时读完全部。
- 每个请求各自 15 秒，没有总时限，不重试。MCP 客户端自己的超时（SDK 默认 60 秒）本 server 改不了；后端在本机，每页是毫秒级，个人数据量不会接近。
- **任一页失败（包括 4xx）→ 整个工具失败。** 不能用现有的 `findInAllPages`：它把 4xx 当作"没有重复"，在这里会变成空流水。

**读取途中数据变动**：每页的 `totalItems` 必须与第 1 页相同，且不能出现重复的流水行 `id`。不符合 → 整个工具失败：`读取资金流水时数据有变动，请再调用一次`。
- 只读到一页时不做比较，绝大多数情况不会遇到。
- 新增、删除、改时间跨页都会触发；如果不检查，删除或改时间会漏行，`totalItems` 也会错。
- 查不出的：只改金额（行数和次序不变），前后页的 `balanceAfter` 可能不一致；`cash/summary` 与流水之间恰好有人录入。再调一次即一致。

### 说明（description）
> 只读：按账户查看现在的现金（totalCash 总现金、frozenCash 冻结、availableCash 可用）和资金流水，最近的在前。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。【类型】types 可多个：DEPOSIT 入金、WITHDRAWAL 出金、FEE 费用、DIVIDEND 股息、INTEREST 利息、TRADE 买卖期权和股票的收付（含被指派、行权、零股现金）。默认不含 TRADE；tradeRowCount 是同一日期范围内没有列出的交易收付条数，加上 TRADE 可以列出。可用 startDate / endDate（美东，可只填一端）筛选；三个现金数总是现在的，不随日期变化。【怎么读】amount 带正负。balanceAfter 是这一笔之后该账户自己的现金，不含持仓市值，也计入了没有列出的交易收付。symbol 只有股息才有，null 表示没有填。【不是盈亏】入金、出金不是盈亏；交易收付（如开仓权利金）也不是，已实现盈亏用 get_pnl_by_symbol 或 list_closed_trades 看。以前按入金记录、还没改类型的股息在这里是入金。【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部，也不要自己把列表加起来当合计；股息、利息、费用的合计用 get_pnl_by_symbol。【分工】每笔交易的明细用 list_trades；持仓市值用 get_unrealized_pnl。【记错了】本 MCP 不能修改或删除，请用户到网页资金页处理。本工具不连接券商、不下任何真实订单。

### 示例（验收 5，只列甲）
```json
{
  "page": 1, "size": 20,
  "accounts": [
    {
      "accountId": 1, "accountName": "甲账户",
      "totalCash": "50263.05", "frozenCash": "5000.00", "availableCash": "45263.05",
      "totalItems": 1, "remaining": 0, "tradeRowCount": 4,
      "entries": [
        { "id": 1, "occurredAtLocal": "2026-10-01T09:30:00", "type": "DEPOSIT", "sourceType": "DEPOSIT", "symbol": null,
          "amount": "50000.00", "balanceAfter": "50000.00", "description": null, "note": null }
      ]
    }
  ]
}
```

---

## `get_pnl_by_symbol`

| 参数 | 类型 | 说明 |
|------|------|------|
| `accountId` | 整数，可选 | |
| `range`、`startDate`、`endDate` | 同 `get_account_performance` | 默认 `ALL`；校验和后端错误也相同 |

**`range` 总是明确发给后端**，没传时发 `ALL`。`GET /api/pnl-summary` 不带 `range` 时走旧规则，会接受单独的日期，不会报"只有自定义范围可以指定开始 / 结束日期"。

顶层：`range`、`accounts[]`。每个账户：

| 字段 | 来源 |
|------|------|
| `accountId`、`accountName` | |
| `startDate`、`endDate` | 实际起止日期，取自 **`period`**。不用顶层同名字段：它们是筛选条件，`ALL` 时为 `null` |
| `closedCount`、`realizedPnlTotal` | 顶层，范围内的已实现合计 |
| `option`、`stock` | 顶层，各有 `closedCount`、`realizedPnl` |
| `dividends`、`interest`、`accountFees` | 顶层，范围内的值（不是 `allTime`）。费用为负数。没有时 `null` |
| `symbols[]` | `symbolTable[]`，行和次序原样：`symbol`、`closedCount`、`realizedPnl`、`option`、`stock`、`dividends` |

- `symbol` 为 `null` 的行是没有填标的的股息，最多一行，在最后。
- 与 `get_period_pnl` 不同，这里 `null` 不换成 `"0.00"`。
- 去掉：`bySymbol`、`byMonth`、`monthSeries`、`symbolRanking`、`allTime`、`unrealized`、两个含未实现的合计。

### 说明（description）
> 只读：按账户查看一段时间内每个标的的已实现盈亏和股息，另有该账户在这段时间的已实现合计（realizedPnlTotal，option 期权、stock 股票）、股息、利息、账户费用；与网页盈亏分析「已实现」的按标的表相同。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。range 默认 ALL；CUSTOM 时用 startDate / endDate（美东 YYYY-MM-DD，可只填一端），其它范围不能带日期。【分开看】已实现盈亏不含股息、利息、账户费用，不要加进已实现；accountFees 是负数。也不含仍持有的持仓，未实现盈亏用 get_unrealized_pnl。【按标的】symbols 已按后端的次序排好。symbol 为 null 的一行是没有填标的的股息。拆股调整后合约（如 ZEXA1）的盈亏归在 ZEXA 下；股息按录入时填的代码。以前按入金记录、还没改类型的股息不在这里。null 表示没有，合计直接用后端给出的。【日期】都是美东；平仓和卖出按成交日，作废按到期日，被指派 / 行权按其日期，开仓收付的权利金在平仓前不计入。【笔数】一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用笔数算胜率。【分工】当月 / 本季 / 今年的已实现合计用 get_period_pnl；每一笔平仓用 list_closed_trades；每一笔股息、利息、费用用 get_cash_ledger。【记错了】本 MCP 不能修改或删除，请用户到网页处理。本工具不连接券商、不下任何真实订单。

### 示例（验收 7，只列测试甲，省略 QRTV、MNOX）
```json
{
  "range": "ALL",
  "accounts": [
    {
      "accountId": 1, "accountName": "测试甲", "startDate": "2026-12-14", "endDate": "2026-12-29",
      "closedCount": 2, "realizedPnlTotal": "98.70",
      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 1, "realizedPnl": "30.00" },
      "dividends": "70.00", "interest": "3.20", "accountFees": "-25.00",
      "symbols": [
        { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
          "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "45.00" },
        { "symbol": null, "closedCount": 0, "realizedPnl": "0.00",
          "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "5.00" }
      ]
    }
  ]
}
```

---

## 旧工具的说明

| 位置 | 原文 | 改为 |
|------|------|------|
| `get_period_pnl` | 不含账户费用，费用在网页的盈亏分析页（总览）里看。 | 不含账户费用，费用用 get_pnl_by_symbol 看。 |
| `record_cash_income`，"成功时返回后端的资金记录（…）。"之后 | （无） | 可以用 get_cash_ledger 核对是否已经记入。 |

`record_cash_income` 结果不明时的提示和做法不变：仍是用同样的参数再调一次，由查重判断。

`mcp/README.md`：
- 工具表加四行，只读名单，工具数 26；
- "本 MCP 没有查看资金流水的工具，所以用同样的参数再调一次" → "用同样的参数再调一次"，并加"可以用 `get_cash_ledger` 核对"；
- `get_period_pnl` 的费用一句同上表；
- "不提供"去掉：查询资金流水、按任意日期范围的盈亏、已实现的逐笔和按标的明细、按标的的股息、股票交易历史查询。

## 实现要点

- 新文件 `mcp/src/tradeRecords.ts`（`list_trades`、`list_closed_trades`）、`cashLedger.ts`、`pnlBySymbol.ts`；账户、分页、失败转换用 FEAT-071 的 `accountQueries.ts`；`server.ts` 注册。
- `cashIncome.ts` 文件头"本 MCP 没有查看资金流水的工具"的注释同步修改；逻辑不变。
- `docs/architecture.md` 的 MCP 一节同步。
- 测试：每条验收至少一个；共用夹具在 `mcp/test/accountHarness.ts`；另测流水提前停、跨页命中、`totalItems` 变化和重复行时失败、第 2 页 4xx 时失败、未知 `sourceType` 归入 `TRADE`、不存在的日期、`range` 总是发送、缺字段时失败、说明长度。

## 会受影响的旧测试

| 测试 | 原因 | 谁 |
|------|------|----|
| `mcp/test/tools.test.ts` | 工具清单 22 → 26 | backend |
| `mcp/test/periodPnl.test.ts`（第 149 行） | 费用一句 | backend |
| e2e `feat-057`（第 709 行） | 费用一句的正则要求提到"网页" | qa |
| e2e `feat-053`、`055`、`056`、`057` 的工具名单，`058`、`060`、`070` 的工具数，以及 FEAT-071 的新 spec | 22 → 26 | qa |
