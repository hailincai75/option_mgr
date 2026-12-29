# FEAT-071 MCP 查看到期提醒、展期链、账户表现

需求：`docs/requirements/FEAT-071-mcp-alerts-rolls-performance.md`；Q372 = B。只加 MCP 工具，**后端不变**：没有新端点、字段、错误码、迁移。字段的含义以各功能契约为准：[FEAT-065](FEAT-065.md)、[FEAT-024](FEAT-024.md)、[FEAT-064](FEAT-064.md)、[FEAT-066](FEAT-066.md)、[FEAT-069](FEAT-069.md)。标的、账户、金额均为虚构。

| 工具（19 → 22 个） | 每个账户调用的后端接口 |
|------|------|
| `get_expiration_alerts` | `GET /api/expiration-alerts` |
| `list_roll_chains` | `GET /api/option-rolls/chains`（不带 `status`）和 `GET /api/option-rolls/suggestions` |
| `get_account_performance` | `GET /api/account-value-history?range=&startDate=&endDate=` |

原有 19 个工具的参数和返回不变，只有三处说明各加一句（见文末）。

---

## 共同规则（FEAT-072 同样适用）

**账户**
- `accountId`：整数，可选。传了 → `GET /api/accounts/{id}`；不传 → `GET /api/accounts`。与 `get_period_pnl` 相同。
- 之后每个账户用自己的 `X-Account-Id` 单独请求，不用 `ALL`。各账户并发，同一账户的几个接口也并发。
- 返回 `accounts[]`，每项以 `accountId`、`accountName` 开头，顺序同 `list_accounts`。没有数据的账户也有一项。没有跨账户合计。

**分页**（工具有 `page` / `size` 时）

| 参数 | 类型 | 默认 | 不合法时（不发请求） |
|------|------|------|------|
| `page` | 整数 ≥ 1 | 1 | `page 请用从 1 开始的整数` |
| `size` | 整数 1–100 | 20 | `size 请用 1 到 100 的整数` |

- 对每个账户分别计算。返回顶层有 `page`、`size`（实际使用的值），每个账户有：
  - `totalItems`：过滤后的总条数；
  - `remaining` = max(0, `totalItems` − `page` × `size`)；
  - `message`：只在 `remaining` > 0 时出现，否则**没有这个键**：`还有 {remaining} 条没有列出，用 page: {page + 1} 继续查看`。
- 页码超过最后一页：列表为空，`totalItems` 照给，`remaining` 0，不是错误。

**参数**
- 都是 strict：未知参数 → `本工具没有这些参数：…`，不发请求。
- 日期是字符串 `YYYY-MM-DD`（美东），除注明外由后端校验。`symbol` 不分大小写，前后空白忽略；空白字符串等于没传。

**返回**
- 金额、笔数、文案原样，`null` 照旧保留。字段名沿用后端，不加注解。下面没有列出的后端字段都不返回。
- 约定的字段缺失或类型不对 → 整个工具失败（现有的 `结构不符合约定` 提示），不当成 0 或空。

**失败**：任一请求失败 → 整个工具 `isError`，不含任何账户的数据；不重试。

| 情况 | 返回 |
|------|------|
| 后端 4xx / 5xx | `httpStatus` + 后端错误体原样（5xx 另有现有的 `hint`） |
| 没有运行 | Q286：`Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd` |
| 单个请求超过 15 秒 | `Option Manager 后端没有响应（… 超时），…` |

- 多个请求同时失败时返回其中一个的错误，不保证是哪一个。
- 注解：`readOnlyHint: true, idempotentHint: true, openWorldHint: false`。每个工具的说明少于 2048 个字符。

---

## `get_expiration_alerts`

输入：`accountId`（可选）。不分页，行数和次序同后端。

每个账户：

| 字段 | 来源 |
|------|------|
| `accountId`、`accountName` | |
| `asOfLocal` | 原样，判断时间（美东） |
| `attentionCount`、`upcomingCount` | 原样 |
| `attention[]`、`upcoming[]` | 行，见下 |
| `unjudgedLabel` | `unjudged.label`，没有时 `null` |

每行：

| 字段 | 说明 |
|------|------|
| `contractLabel`、`symbol`、`expirationDate`、`strike`、`optionType`、`direction`、`contracts` | 合约、方向、张数 |
| `dte`、`remainingTradingDays`、`phase`、`statusLabel` | 剩余天数（已过期为负）、交易日、到期状态 |
| `moneyness`、`moneynessLabel` | 价内 / 价外；已过期的行为 `null`，没有报价时 `moneynessLabel` 有说明 |
| `quote` | `symbol`、`price`、`quoteTimeLocal`、`stale`、`label`；没有报价或已过期为 `null` |
| `settlement` | `type`、`cashToPay`、`shares`、`label`、`note`；已过期为 `null` |
| `coveredShares`、`uncoveredContracts`、`uncoveredShares` | 只有未过期的空头 call 有值 |
| `uncoveredShortfallAtLocal`、`uncoveredShortfallHeldShares` | 股票曾不够覆盖时才有值 |
| `reasons` | 字符串数组 = `reasons[].label` |
| `tags` | 字符串数组 = `tags[].label` |
| `adjusted`、`adjustmentLabel` | 调整后合约说明 |

去掉：顶层 `asOf`、`asOfDate`、`totalCount`、`unjudged` 的分项个数；行的 `group`、`far`、`expiryFilter`、`daysPastExpiration`、差额的分项、`multiplier`、交割物分项、`availableShares`、UTC 时间、临时休市和提前收盘的分项（文字已在 `tags`）。

### 说明（description）
> 只读：按账户列出期权的到期和指派提醒，内容与网页首页相同。attention 是需关注的（已过期未处理、今天到期、价内或接近行权价的空头、报价不可用等，原因在 reasons），upcoming 是 7 天内到期的其它持仓。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户个数。【什么时候查】用户问持仓或盈亏时，如果本次对话还没查过，顺便查一次，有需关注的就告诉用户；每次对话最多顺便查一次。用户直接问到期、指派时随时可查。【报价】用的是库里最近一次的报价，本工具不触发刷新；想要最新价先调 refresh_quotes。报数字时带上报价时间；标有「报价已过期」时要告诉用户。【只是提醒】价内不等于已被指派。不能据此记录被指派、行权或作废，实际结果必须由用户或券商确认。【未判断的】unjudgedLabel 不为空时要告诉用户：这些较远到期的空头没有判断价内 / 价外。【没有除息日数据】call 可能因除息提前被指派，这里不会提示。只陈述事实，不给操作建议。【null】表示不适用或算不出，不是 0。【分工】批次、可平张数、可记录的张数和日期用 list_option_positions；市值和未实现盈亏用 get_unrealized_pnl。本工具不连接券商、不下任何真实订单。

### 示例（验收 1，省略部分行）
```json
{
  "accounts": [
    {
      "accountId": 1, "accountName": "甲", "asOfLocal": "2026-12-28T11:05:00",
      "attentionCount": 4, "upcomingCount": 2,
      "attention": [
        {
          "contractLabel": "ZEXA 2026-12-31 50 P", "symbol": "ZEXA", "expirationDate": "2026-12-31", "strike": "50",
          "optionType": "PUT", "direction": "SHORT", "contracts": 1,
          "dte": 3, "remainingTradingDays": 3, "phase": "UPCOMING", "statusLabel": "3 天后到期（3 个交易日）",
          "moneyness": "ITM", "moneynessLabel": "价内 2.00（4.00%）",
          "quote": { "symbol": "ZEXA", "price": "48.00", "quoteTimeLocal": "2026-12-28T10:45:00", "stale": false,
                     "label": "ZEXA 48.00（12-28 10:45）" },
          "settlement": { "type": "ASSIGNMENT", "cashToPay": "5000.00", "shares": 100,
                          "label": "若被指派：付 5,000.00，买入 100 股", "note": null },
          "coveredShares": null, "uncoveredContracts": null, "uncoveredShares": null,
          "uncoveredShortfallAtLocal": null, "uncoveredShortfallHeldShares": null,
          "reasons": ["价内"], "tags": [], "adjusted": false, "adjustmentLabel": null
        }
      ],
      "upcoming": [],
      "unjudgedLabel": null
    }
  ]
}
```
（实际 `attention` 有 4 行，这一行是第 3 行；`upcoming` 有 2 行。）

---

## `list_roll_chains`

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `accountId` | 整数 | 所有账户 | |
| `status` | `IN_PROGRESS` / `ENDED` / `ALL` | `IN_PROGRESS` | 其它值直接报错：`status 只能是 IN_PROGRESS、ENDED、ALL` |
| `symbol` | 字符串 | 不过滤 | 与链的 `symbol` 相等。链的 `symbol` 是交割标的，所以填 `ZEXA`，填 `ZEXA1` 查不到 |
| `includeRows` | 布尔 | `false` | 带每笔明细 |
| `page` / `size` | | 1 / 20 | |

**处理**：取该账户的全部链 → 按 `symbol` 过滤 → 数进行中和已结束 → 按 `status` 过滤 → 截取一页。

**次序保持后端的**：进行中在前，最近到期的先；已结束的在后，最近结束的先。

每个账户：`accountId`、`accountName`、`inProgressCount`、`endedCount`（按 `symbol` 过滤后，不受 `status` 和分页影响）、`totalItems`、`remaining`、`message`、`chains[]`、`suggestions[]`。

`chains[]`：

| 字段 | 说明 |
|------|------|
| `chainId`、`symbol`、`optionType`、`direction`、`status`、`statusLabel`、`rollCount` | 原样 |
| `cumulativeNet`、`realizedPnl` | 累计净收、已实现，总有值 |
| `currentPnl`、`currentPnlLabel` | 当前盈亏；进行中而算不出时为 `null`，`currentPnlLabel` 是原因（`无报价` / `已到期，待处理`） |
| `finalPnl` | 最终盈亏，已结束才有值 |
| `openContracts[]` | `contractLabel`、`contracts`、`direction`、`adjustmentLabel`、`unrealizedPnl`、`unrealizedLabel` |
| `startDate`、`endDate` | 美东日期；进行中的 `endDate` 为 `null` |
| `rows[]` | 只在 `includeRows: true` 时有这个键 |

`rows[]`（时间升序，全部给出，不分页）：`tradeId`、`tradedAtLocal`、`typeLabel`、`action`、`contractLabel`、`adjustedContractLabel`、`splitRatio`、`contracts`、`cashChange`、`realizedPnl`、`rollNumber`、`rollNetAmount`。
- `rollNetAmount` 是**整次展期**的净额，同一次的平仓行和开仓行带相同的值，不能逐行相加。

`suggestions[]`（可能的展期，后端 `items[]` 的次序；**不受 `status`、`symbol`、分页影响**）：`close` 和 `candidates[]`，每笔为 `tradeId`、`action`、`tradedAtLocal`、`contractLabel`、`contracts`、`cashChange`。没有时 `[]`。

去掉：各处的 UTC 时间；合约分项（已有 `contractLabel`）；`endReason`、`currentPnlStatus`、`unrealizedStatus`；明细行的 `type`、`links`；响应的 `asOfDate`。

### 说明（description）
> 只读：按账户列出期权展期链（平掉旧合约、换到新合约的一串交易），与网页策略页的「展期链」相同。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项，没有跨账户合计。默认只列进行中的；status 用 ENDED 看已结束的，ALL 看全部。inProgressCount、endedCount 不受 status 影响，用户问某个标的时，已结束的也有就告诉他。symbol 填股票代码，拆股 / 合股后仍填股票代码（如 ZEXA，不填 ZEXA1）。includeRows: true 带每笔明细。【金额】cumulativeNet 累计净收含还没平仓的权利金，不等于已赚到的钱；realizedPnl 是已实现；currentPnl 是进行中的当前盈亏，finalPnl 是已结束的最终盈亏。null 表示不适用或算不出（原因在 currentPnlLabel），不是 0。rollNetAmount 是整次展期的净额，同一次的几行带相同的值，不要相加。链不含股票盈亏，也不含账户费用和股息。【可能的展期】suggestions 不为空时，相关的链可能还不完整：要告诉用户，并请用户到网页策略页的「展期链」确认；本工具不能确认或忽略。suggestions 总是该账户的全部提示，不按 status、symbol 过滤。【没有列完】remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部。【分工】没有展期过的仓位不在这里，用 list_option_positions。当前盈亏用库里最近一次报价，想要最新价先调 refresh_quotes。本工具不连接券商、不下任何真实订单。

### 示例（验收 3，省略部分 `suggestions`）
```json
{
  "page": 1, "size": 20,
  "accounts": [
    {
      "accountId": 1, "accountName": "甲", "inProgressCount": 1, "endedCount": 0, "totalItems": 1, "remaining": 0,
      "chains": [
        {
          "chainId": "R1", "symbol": "ZEXA", "optionType": "CALL", "direction": "SHORT",
          "status": "IN_PROGRESS", "statusLabel": "进行中", "rollCount": 2,
          "cumulativeNet": "244.75", "realizedPnl": "54.40",
          "currentPnl": "124.75", "currentPnlLabel": null, "finalPnl": null,
          "openContracts": [
            { "contractLabel": "ZEXA 2027-01-15 52 C", "contracts": 1, "direction": "SHORT", "adjustmentLabel": null,
              "unrealizedPnl": "70.35", "unrealizedLabel": null }
          ],
          "startDate": "2026-10-20", "endDate": null
        }
      ],
      "suggestions": [
        {
          "close": { "tradeId": 8, "action": "BTC", "tradedAtLocal": "2026-11-16T10:00:00",
                     "contractLabel": "QRTV 2026-11-20 45 P", "contracts": 1, "cashChange": "-90.65" },
          "candidates": [
            { "tradeId": 9, "action": "STO", "tradedAtLocal": "2026-11-24T10:00:00",
              "contractLabel": "QRTV 2026-12-18 44 P", "contracts": 1, "cashChange": "110.35" }
          ]
        }
      ]
    }
  ]
}
```
验收 4 的 `status: ALL`、`size: 1`：`totalItems` 2、`remaining` 1、`message` `还有 1 条没有列出，用 page: 2 继续查看`。

---

## `get_account_performance`

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `accountId` | 整数 | 所有账户 | |
| `range` | `LAST_1_MONTH` / `LAST_3_MONTHS` / `THIS_YEAR` / `LAST_12_MONTHS` / `ALL` / `CUSTOM` | `ALL` | 总是明确发给后端。其它值直接报错：`range 只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM` |
| `startDate` / `endDate` | 字符串 | 不发送 | 只用于 `CUSTOM`，可只填一端。原样交给后端校验 |
| `includeDaily` | 布尔 | `false` | |
| `page` / `size` | | 1 / 20 | 只用于每日数据。没有 `includeDaily: true` 时传了 → 直接报错：`page、size 只用于每日数据，请同时传 includeDaily: true` |

日期错误由后端返回（都是 400，`details` 为中文原因）：

| 情况 | `code` | `details` |
|------|------|------|
| `CUSTOM` 不带日期 | `VALIDATION_ERROR` | `startDate`：`自定义范围至少要填开始日期或结束日期` |
| 其它范围带日期 | `VALIDATION_ERROR` | `range`：`只有自定义范围可以指定开始 / 结束日期` |
| 开始晚于结束 | `VALIDATION_ERROR` | `endDate`：`开始日期不能晚于结束日期` |
| 格式不对 | `BAD_REQUEST` | `日期格式不正确（YYYY-MM-DD）` |

顶层：`range`；`includeDaily` 时另有 `page`、`size`。每个账户：

| 字段 | 来源 |
|------|------|
| `accountId`、`accountName` | |
| `startDate`、`endDate` | 实际起止日期（后端顶层同名字段）。没有记录时 `startDate` 为 `null` |
| `latest` | 范围内最后一个有总值的日子：`date`、`status`（`OK` / `ESTIMATED`）、`totalValue`、`netInvested`、`cumulativePnl`；没有时 `null` |
| `rangePnl`、`rangePnlFromDate`、`rangePnlToDate` | 区间盈亏和两个日期；有总值的日子少于 2 个时都为 `null` |
| `breakdown` | 见下；`rangePnl` 为 `null` 时为 `null` |
| `valuedCount`、`estimatedCount`、`gapCount` | 有总值（含估算）、估算、缺口的天数 |
| `totalItems`、`remaining`、`message`、`days[]` | 只在 `includeDaily: true` 时有这些键 |

`breakdown`：
- `stock`、`option`、`total`：各有 `realizedPnl`、`unrealizedPnlChange`、`pnl`；
- `dividends`、`interest`、`accountFees`（负数）、`pendingFraction`、`unclassified`：为 0 时后端给 `null`。
- `stock.pnl` + `option.pnl` + 这五项 = `total.pnl` = `rangePnl`（`null` 按 0）。`total.pnl` **已包含**这五项；`total.realizedPnl`、`total.unrealizedPnlChange` 只是股票和期权之和，不含它们。
- `unclassified`（未归类差额）正常总是 `null`；万一有值，不返回就会让各项加起来对不上，所以保留。

`days[]`：后端 `points[]` **倒序**（最近的在前）再截取一页：`date`、`status`（`OK` / `ESTIMATED` / `GAP`）、`totalValue`、`netInvested`、`cumulativePnl`、`reasons`（字符串数组 = `reasons[].message`）。`totalItems` = 范围内的全部天数，含缺口。

去掉：`asOfDate`、`period`、`firstValuedDate`、`lastValuedDate`；`breakdown` 的 `from`、`to`、`change` 和期初 / 期末未实现；每日的 `cash`、市值分项。

### 说明（description）
> 只读：按账户查看历史表现（每日收盘的账户总值、净投入、累计盈亏，以及一段时间的盈亏和来源），与网页的盈亏分析相同。accountId 可选（整数 id，用 list_accounts 查）；不传 = 所有账户，每个账户一项。range 默认 ALL；CUSTOM 时用 startDate / endDate（美东 YYYY-MM-DD，可只填一端），其它范围不能带日期。默认只返回汇总；includeDaily: true 另按天列出，最近的在前，page、size 只用于每日数据，汇总不受分页影响。【按收盘价】latest 是范围内最后一个有总值的日子，不是现在；报数字时带上日期。现在的未实现盈亏用 get_unrealized_pnl，两者不要相减。【净投入】netInvested 是入金减出金，再加转入股票的成本，不是盈亏；入金、出金不影响 rangePnl。【区间盈亏】rangePnl 是从 rangePnlFromDate 收盘到 rangePnlToDate 收盘的变化，至少要有两个有总值的日子。breakdown 是它的来源：股票、期权的已实现和未实现的变化，以及股息、利息、费用、待入账零股。total.pnl 已包含股息、利息、费用、待入账零股和未归类差额，不要再加一次。【估算和缺口】estimatedCount 或 gapCount 大于 0 时要告诉用户；includeDaily 可以看到是哪些天和原因。null 表示没有或算不出，不是 0。【不能相加】各账户的 rangePnl 不要相加当作网页「全部账户」的数字：账户开始的日期不同，结果可能不一样。【没有列完】remaining 大于 0 时告诉用户还有多少天没列出。【分工】当月 / 本季 / 今年的已实现盈亏用 get_period_pnl。不含收益率、回撤或与指数的对比，不要自己推算。本工具不连接券商、不下任何真实订单。

### 示例（验收 7：测试甲，`includeDaily: true`、`size: 2`；不带 `includeDaily` 时就是验收 5）
```json
{
  "range": "ALL", "page": 1, "size": 2,
  "accounts": [
    {
      "accountId": 1, "accountName": "测试甲", "startDate": "2026-12-14", "endDate": "2026-12-18",
      "latest": { "date": "2026-12-18", "status": "OK", "totalValue": "28088.05", "netInvested": "28000.00", "cumulativePnl": "88.05" },
      "rangePnl": "39.35", "rangePnlFromDate": "2026-12-14", "rangePnlToDate": "2026-12-18",
      "breakdown": {
        "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-150.00", "pnl": "-150.00" },
        "option": { "realizedPnl": "188.05", "unrealizedPnlChange": "1.30", "pnl": "189.35" },
        "total": { "realizedPnl": "188.05", "unrealizedPnlChange": "-148.70", "pnl": "39.35" },
        "dividends": null, "interest": null, "accountFees": null, "pendingFraction": null, "unclassified": null
      },
      "valuedCount": 4, "estimatedCount": 0, "gapCount": 1,
      "totalItems": 5, "remaining": 3, "message": "还有 3 条没有列出，用 page: 2 继续查看",
      "days": [
        { "date": "2026-12-18", "status": "OK", "totalValue": "28088.05", "netInvested": "28000.00", "cumulativePnl": "88.05", "reasons": [] },
        { "date": "2026-12-17", "status": "GAP", "totalValue": null, "netInvested": "28000.00", "cumulativePnl": null, "reasons": ["当天没有收盘记录"] }
      ]
    }
  ]
}
```

---

## 三个旧工具的说明

在 `list_option_positions`、`get_unrealized_pnl`、`get_period_pnl` 的说明末尾（现有最后一句"…不下任何真实订单"之前）各加同一句：

> 本次对话还没查过到期提醒时，顺便调一次 get_expiration_alerts，有需关注的就告诉用户；每次对话最多一次。

三个说明现在约 1007、522、869 个字符，加后仍少于 2048，不会被客户端截断。其它文字不变。

## 实现要点

- 新文件 `mcp/src/expirationAlerts.ts`、`rollChains.ts`、`accountPerformance.ts`；共同部分放 `mcp/src/accountQueries.ts`：从 `periodPnl.ts` 移出的 `read` / `accountsFor` / 失败转换，加分页（`remaining`、`message`、截取）。`get_period_pnl` 的行为不变。
- `server.ts` 注册三个工具，加分页参数的 schema。`page` / `size` 的默认值在处理函数里给，不写在 schema 的 `default`，否则分不清 `get_account_performance` 有没有传。
- 文档：`mcp/README.md`（工具表、只读名单、工具数 22、"不提供"去掉已能查的内容）、`docs/architecture.md` 的 MCP 一节。
- 测试：每条验收至少一个；另测未知参数不发请求、`message` 有无、超过最后一页、后端缺字段时失败、`unclassified` 有值、说明长度。

## 会受影响的旧测试

| 测试 | 原因 | 谁 |
|------|------|----|
| `mcp/test/tools.test.ts` | 工具清单 19 → 22 | backend |
| e2e `feat-053`（第 281 行）、`feat-055`（第 515 行）、`feat-056`（第 806 行）、`feat-057`（第 693 行） | 工具名单 | qa |
| e2e `feat-058`（第 768 行）、`feat-060`（第 424 行）、`feat-070`（第 360 行） | 工具数 | qa |

FEAT-072 会再改同样几处（22 → 26）。
