# FEAT-065 到期 / 指派提醒

口径已定：Q354–Q358，以及引用的 Q34 / Q48、Q35、Q10 / Q83、Q122、Q140、Q150、Q214 / Q217、Q270、Q334。标的和账户名均为虚构，数字与需求场景 D 一致。

**兼容性一览**

| 项 | 变化 |
|----|------|
| `GET /api/expiration-alerts` | **新接口**（只读），接受 `X-Account-Id: ALL`（接受 `ALL` 的 GET 从 15 个变为 16 个） |
| 其它接口、MCP | 不变。首页的两个个数仍来自 `GET /api/dashboard` |
| 数据库、错误码、测试支持 | 没有迁移，没有新错误码，没有新的测试支持接口 |

**一个接口供两处使用**：首页卡片和左上角角标用同一个接口、同一个 query key。不另设只返回个数的轻量接口，因为：
- 个数必须先算出每个合约的价内 / 价外和报价状态，轻量接口省不下计算，只省几 KB 传输；
- 共用一份缓存时，首页只发一次请求，角标与卡片的数字不会不一致；
- 一次请求的计算与 `GET /api/option-positions` 相当（重放该账户的期权记录，读一次行情和日历），不访问外部数据源。每 5 分钟一次对本机单用户可以接受，后端不加缓存。

---

## `GET /api/expiration-alerts`

请求头 `X-Account-Id`：账户 id 或 `ALL`，规则同 FEAT-033 / FEAT-035。没有 query 参数。每次按当前记录、行情、日历和时钟计算，不存储提醒。

### 响应 `200 OK`

| 字段 | 类型 | 说明 |
|------|------|------|
| `asOf` / `asOfLocal` | string | 计算时间 / 美东 `YYYY-MM-DDTHH:mm:ss` |
| `asOfDate` | string | 今天（美东），DTE 的基准 |
| `attentionCount` | number | 需关注的行数 = 角标数字 = `attention.length` |
| `upcomingCount` | number | 7 天内到期的行数 = `upcoming.length` |
| `totalCount` | number | 上两项之和 |
| `attention` / `upcoming` | array | 两组的行，已排序，没有时 `[]` |
| `unjudged` | object | 未判断的较远空头，总有值 |

**排序**：每组内到期日 → `symbol` → 行权价（数值）→ `CALL` 在 `PUT` 前（Q35），相同时按 `accountId` 升序。`ALL` 时各账户的行合在一起，不合并相同合约，每行与单账户查询逐字相同，个数为合计。

**`unjudged`**

| 字段 | 类型 | 说明 |
|------|------|------|
| `total` | number | 总数 = 后三项之和 |
| `noQuoteCount` / `quoteStaleCount` / `cashPendingCount` | number | 没有报价 / 报价已过期 / 交割现金未定 |
| `label` | string \| null | 整行文案，原样显示。`total` 为 0 时 `null` |

`label` 例：`另有 3 个较远到期的空头未判断价内 / 价外：没有报价 1 个、交割现金未定 2 个`。为 0 的部分不写，部分之间用 `、`。

### 行

`attention[]` 与 `upcoming[]` 结构相同。"已过期行"指 DTE < 0。带 `*` 的 `label` 是完整文案，页面原样显示，不拼接、不改写。

**合约与分组**

| 字段 | 类型 | 说明 |
|------|------|------|
| `accountId` / `accountName` | number / string | 所属账户（当前名称），单账户也有值。页面只在全部账户时显示 |
| `symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel`、`direction`、`contracts`、`multiplier` | | 与 `GET /api/option-positions` 的同名字段相同。行 key = `accountId` + 前 4 项 |
| `group` | string | `ATTENTION` / `UPCOMING`，与所在数组一致 |
| `far` | boolean | DTE > 7。为 `true` 的行只会在 `attention` |
| `reasons` | array | 列入需关注的全部原因，见下。`upcoming` 的行为 `[]` |

**到期状态**

| 字段 | 类型 | 说明 |
|------|------|------|
| `dte` | number | 日历天，已过期为负 |
| `daysPastExpiration` | number | 已过期天数，未过期为 0 |
| `remainingTradingDays` | number \| null | 剩余交易日（Q125），到期日当天 0，已过期 `null` |
| `phase` | string | 见下表 |
| `statusLabel`* | string | 见下表 |
| `expiryFilter` | string \| null | 点击该行时持仓页的过滤：`expired` / `today` / `7`；`null` = 不带过滤 |

| 条件 | `phase` | `statusLabel` | `expiryFilter` |
|------|---------|---------------|----------------|
| DTE > 0 | `UPCOMING` | `3 天后到期（3 个交易日）` | DTE ≤ 7 为 `7`，否则 `null` |
| DTE = 0，16:00 前 | `TODAY` | `今天到期` | `today` |
| DTE = 0，16:00（含）至 17:30 前 | `TODAY_PENDING` | `到期待确认` | `today` |
| DTE = 0，17:30（含）起 | `TODAY_EXPIRABLE` | `今天到期，待处理` | `today` |
| DTE < 0 | `EXPIRED` | `已过期 4 天，待处理` | `expired` |

提前收盘日也用 16:00 / 17:30（Q122）。

**价内 / 价外**（已过期行除 `nearStrike` 为 `false` 外都为 `null`）

| 字段 | 类型 | 说明 |
|------|------|------|
| `moneyness` | string \| null | `ITM` 价内 / `ATM` 平值 / `OTM` 价外；没有标的价时 `null` |
| `moneynessLabel`* | string \| null | `价内 2.00（4.00%）`、`平值`、`价外 0.50（1.03%）`；调整后合约 `每张价外 32.00（6.40%）`；没有标的价时 `没有标的报价，无法判断价内 / 价外` |
| `difference` | string \| null | 差额的绝对值，方向看 `moneyness`；`ATM` 为 `"0.00"` |
| `differencePercent` | string \| null | 差额的百分比，绝对值，scale 2 |
| `differenceBasis` | string \| null | `PER_SHARE`；调整后合约 `PER_CONTRACT`。`moneyness` 为 `null` 时 `null` |
| `nearStrike` | boolean | 规则 3：平值，或价外且 ≤ 5%。空头、多头都计算；没有标的价时 `false` |

**标的报价 `quote`**（已过期行、没有标的价时为 `null`）

| 字段 | 类型 | 说明 |
|------|------|------|
| `symbol` | string | 报价的标的。调整后合约为交割标的 |
| `price` | string | 用于判断的价格，手动价优先（Q140） |
| `source` | string | `YAHOO` / `CBOE` / `FINNHUB` / `MANUAL` |
| `quoteTime` / `quoteTimeLocal` | string | 报价时间；`MANUAL` 时为录入时间 |
| `stale` | boolean | 报价已过期，见「报价是否过期」 |
| `label`* | string | `ZEXA 48.00（12-28 10:45）`；手动价 `WOLV 9.00（手动，12-28 11:05）`。时间为美东 |

**指派 / 行权 `settlement`**（整个持仓合计；已过期行为 `null`）

| 字段 | 类型 | 说明 |
|------|------|------|
| `type` | string | `ASSIGNMENT`（空头）/ `EXERCISE`（多头） |
| `stockSide` | string | `BUY`（空头 put、多头 call）/ `DELIVER`（空头 call、多头 put） |
| `cashToPay` | string \| null | `BUY` 时 = 行权价 × multiplier × 张数；`DELIVER` 时 `null` |
| `shares` | number | 每张交割股数 × 张数（普通合约 = multiplier × 张数） |
| `label`* | string | `若被指派：付 5,000.00，买入 100 股`、`若被指派：交出 100 股`、`若行权：付 3,200.00，买入 100 股`、`若行权：交出 100 股` |
| `note`* | string \| null | 多头且 `ITM`：`到期时价内通常会被自动行权`；其它 `null` |

**覆盖**：`coveredShares`、`uncoveredContracts`、`uncoveredShares`、`availableShares`、`uncoveredShortfallAt`、`uncoveredShortfallAtLocal`、`uncoveredShortfallHeldShares`，含义、格式与持仓行相同（FEAT-039 / 062）。只有未过期的空头 call 有值，其它行都为 `null`（持仓行的多头 put 有 `availableShares`，这里没有）。页面用现有的 `coverageTags()` 显示 `已覆盖 N 股` / `未覆盖`。

**调整后合约**：`adjusted`、`adjustmentLabel`、`deliverableSymbol`、`deliverableSharesPerContract`、`deliverableCashPerContract`、`deliverableCashPending`，与持仓行相同（FEAT-062），已过期行也有值。

**休市**

| 字段 | 类型 | 说明 |
|------|------|------|
| `expiresOnAdhocClosure` / `adhocClosureEventName` | boolean / string \| null | 与持仓行相同（FEAT-042），已过期行也有值 |
| `earlyCloseTime` | string \| null | 只有今天到期且今天提前收盘时有值，如 `"13:00"` |

**`tags`**：要显示的标签，每项 `code`、`label`，按下表顺序，没有时 `[]`。

| `code` | `label` | 出现条件 |
|--------|---------|----------|
| `EARLY_CLOSE` | `今天 13:00 提前收盘` | `earlyCloseTime` 有值 |
| `ADHOC_CLOSURE` | `临时休市` | `expiresOnAdhocClosure`，已过期行也有 |
| `NEAR_STRIKE` | `接近行权价` | `nearStrike` |
| `QUOTE_STALE` | `报价已过期` | `quote.stale` |
| `DELIVERABLE` | `按交割物` | 调整后合约且 `moneyness` 有值 |
| `DELIVERABLE_CASH_PENDING` | `交割现金未定` | `deliverableCashPending` 且未过期 |

**`reasons`**：每项 `code`、`label`，按下表顺序。用于测试和说明；页面不必显示，内容已在状态、价内 / 价外和标签里。

| `code` | `label` | 条件 |
|--------|---------|------|
| `EXPIRED` | `已过期未处理` | DTE < 0，此时只有这一项 |
| `EXPIRES_TODAY` | `今天到期` | DTE = 0，空头和多头都算 |
| `IN_THE_MONEY` | `价内` | 空头，`ITM` |
| `NEAR_STRIKE` | `接近行权价` | 近期空头，`nearStrike` |
| `NO_QUOTE` | `没有标的报价` | 近期空头，没有标的价 |
| `QUOTE_STALE` | `报价已过期` | 近期空头，`quote.stale` |
| `DELIVERABLE_CASH_PENDING` | `交割现金未定` | 近期空头，`deliverableCashPending` |

较远的行只会有 `IN_THE_MONEY`，即使同时有 `报价已过期` 标签，因为其它原因不会使较远的合约列入（规则 1）。

### 错误

| 情况 | HTTP / code |
|------|------|
| 缺少请求头 / 不是整数或 `ALL` / 账户不存在 | 同 FEAT-033：`ACCOUNT_REQUIRED` / `BAD_REQUEST` / `ACCOUNT_NOT_FOUND` |
| 其它 HTTP 方法 | 405 `METHOD_NOT_ALLOWED` |
| 计算失败 | 500 `INTERNAL_ERROR`。不返回部分结果，所以失败不会显示成"没有提醒" |

没有行情、行情拉取失败都不是错误，照常返回 200。

---

## 计算规则

### 分组

按顺序判断每个未平合约（一个账户的一个合约一行）：

1. DTE < 0 → 需关注。
2. 0 ≤ DTE ≤ 7 → `reasons` 不为空则需关注，否则 7 天内到期。
3. DTE > 7 的多头 → 不返回、不计数。
4. DTE > 7 的空头，第一个符合的为准：

| 顺序 | 条件 | 结果 |
|------|------|------|
| 1 | 没有标的价 | 未判断：没有报价 |
| 2 | `ITM`，且不是"交割现金未定的 put" | 需关注（报价已过期也照列） |
| 3 | 报价已过期 | 未判断：报价已过期 |
| 4 | 交割现金未定 | 未判断：交割现金未定 |
| 5 | 其它 | 不返回、不计数 |

**交割现金未定时 call 与 put 不同**：现金按 0 计算，补上后交割物价值只会增加。call 已经价内就一定仍是价内，所以列入；put 算出的价内可能变成价外，所以计入未判断。近期空头只要交割现金未定就在需关注，不分 call / put。

### 价内 / 价外与取整

S = 标的价，K = 行权价，M = multiplier。

| | 普通合约 | 调整后合约 |
|---|---|---|
| 比较值 A | S | 每张交割股数 × 交割标的价 + 每张交割现金（未定按 0） |
| 基准 B | K | K × M |
| 差额 D | call = A − B，put = B − A | 同左 |

- **判断只用未取整的值**：D > 0 价内，D = 0 平值，D < 0 价外；接近行权价 = D ≤ 0 且 \|D\| × 100 ≤ 5 × B。
- `difference`、`price`：精确值，不取整，至少 2 位小数、去掉多余的 0（同 FEAT-016 的价格格式）。所以价内不会显示成 `价内 0.00`。
- `differencePercent` = \|D\| × 100 ÷ B，HALF_UP 2 位。只用于显示：\|D\| ÷ B = 5.001% 显示 `5.00%`，但不算接近行权价。
- `cashToPay`：HALF_UP 到分。
- 文案中的金额和价格带千位分隔（`5,000.00`），JSON 数值字段不带。股数不带分隔。

### 报价是否过期

价格和时间沿用持仓行 `underlyingQuote` 的数据（FEAT-016 / 052）：有手动价时用 `manualPrice` 和 `manualEnteredAt`，否则用自动价和 `quoteTime`。指数只有手动价。不看拉取是否成功，所以与持仓行的 `fetchFailed` / `staleLabel`（`行情未更新…`）是两回事，可能不同时出现。

T = 报价时间，**当天收盘** = 16:00；日历该日有提前收盘时间时用该时间：

| 现在（美东） | 已过期的条件 |
|------|------|
| 交易日的 09:30（含）至当天收盘（不含） | 现在 − T **超过** 90 分钟（正好 90 分钟不算，与 Q270 顶部提示一致） |
| 其它时间 | T 早于"最近一次收盘 − 30 分钟"（正好 30 分钟不算） |

**最近一次收盘**：今天是交易日且已到当天收盘 → 今天的收盘；否则往前找第一个交易日（跳过周末、假日、临时休市）的收盘。

| 现在 | 最近一次收盘 | 早于此时算过期 |
|------|------|------|
| 12-29（周二）08:00 | 12-28 16:00 | 12-28 15:30 |
| 12-24 15:00（当天 13:00 收盘） | 12-24 13:00 | 12-24 12:30 |
| 12-26（周六）、12-28（周一）09:00 | 12-24 13:00（12-25 休市） | 12-24 12:30 |

提前收盘时间取自已存的 Finnhub `tradingHour`（`09:30-13:00` 的结束时间）。按规则推算的年份、格式无法识别、结束时间不早于 16:00 时按 16:00，不显示提示。

---

## 示例

账户甲 id 1，乙 id 2。时钟 `2026-12-28T16:05:00Z`（美东 11:05）。

**验收 1、2**：`X-Account-Id: 1`
```json
{
  "asOf": "2026-12-28T16:05:00Z", "asOfLocal": "2026-12-28T11:05:00", "asOfDate": "2026-12-28",
  "attentionCount": 4, "upcomingCount": 2, "totalCount": 6,
  "attention": [
    { "accountId": 1, "accountName": "甲",
      "symbol": "IXQZ", "expirationDate": "2026-12-24", "strike": "20", "optionType": "PUT",
      "contractLabel": "IXQZ 2026-12-24 20 P", "direction": "SHORT", "contracts": 1, "multiplier": 100,
      "group": "ATTENTION", "far": false, "reasons": [ { "code": "EXPIRED", "label": "已过期未处理" } ],
      "dte": -4, "daysPastExpiration": 4, "remainingTradingDays": null,
      "phase": "EXPIRED", "statusLabel": "已过期 4 天，待处理", "expiryFilter": "expired",
      "moneyness": null, "moneynessLabel": null, "difference": null, "differencePercent": null,
      "differenceBasis": null, "nearStrike": false,
      "quote": null, "settlement": null,
      "coveredShares": null, "uncoveredContracts": null, "uncoveredShares": null, "availableShares": null,
      "uncoveredShortfallAt": null, "uncoveredShortfallAtLocal": null, "uncoveredShortfallHeldShares": null,
      "adjusted": false, "adjustmentLabel": null, "deliverableSymbol": "IXQZ", "deliverableSharesPerContract": 100,
      "deliverableCashPerContract": null, "deliverableCashPending": false,
      "expiresOnAdhocClosure": false, "adhocClosureEventName": null, "earlyCloseTime": null, "tags": [] },
    { "accountId": 1, "accountName": "甲",
      "symbol": "ZEXA", "expirationDate": "2026-12-31", "strike": "48.5", "optionType": "CALL",
      "contractLabel": "ZEXA 2026-12-31 48.5 C", "direction": "SHORT", "contracts": 1, "multiplier": 100,
      "group": "ATTENTION", "far": false, "reasons": [ { "code": "NEAR_STRIKE", "label": "接近行权价" } ],
      "dte": 3, "daysPastExpiration": 0, "remainingTradingDays": 3,
      "phase": "UPCOMING", "statusLabel": "3 天后到期（3 个交易日）", "expiryFilter": "7",
      "moneyness": "OTM", "moneynessLabel": "价外 0.50（1.03%）", "difference": "0.50", "differencePercent": "1.03",
      "differenceBasis": "PER_SHARE", "nearStrike": true,
      "quote": { "symbol": "ZEXA", "price": "48.00", "source": "YAHOO", "quoteTime": "2026-12-28T15:45:00Z",
                 "quoteTimeLocal": "2026-12-28T10:45:00", "stale": false, "label": "ZEXA 48.00（12-28 10:45）" },
      "settlement": { "type": "ASSIGNMENT", "stockSide": "DELIVER", "cashToPay": null, "shares": 100,
                      "label": "若被指派：交出 100 股", "note": null },
      "coveredShares": 100, "uncoveredContracts": 0, "uncoveredShares": 0, "availableShares": 0,
      "uncoveredShortfallAt": null, "uncoveredShortfallAtLocal": null, "uncoveredShortfallHeldShares": null,
      "adjusted": false, "adjustmentLabel": null, "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 100,
      "deliverableCashPerContract": null, "deliverableCashPending": false,
      "expiresOnAdhocClosure": false, "adhocClosureEventName": null, "earlyCloseTime": null,
      "tags": [ { "code": "NEAR_STRIKE", "label": "接近行权价" } ] },
    { "accountId": 1, "accountName": "甲",
      "symbol": "ZEXA", "expirationDate": "2026-12-31", "strike": "50", "optionType": "PUT",
      "contractLabel": "ZEXA 2026-12-31 50 P", "direction": "SHORT", "contracts": 1, "multiplier": 100,
      "group": "ATTENTION", "far": false, "reasons": [ { "code": "IN_THE_MONEY", "label": "价内" } ],
      "dte": 3, "daysPastExpiration": 0, "remainingTradingDays": 3,
      "phase": "UPCOMING", "statusLabel": "3 天后到期（3 个交易日）", "expiryFilter": "7",
      "moneyness": "ITM", "moneynessLabel": "价内 2.00（4.00%）", "difference": "2.00", "differencePercent": "4.00",
      "differenceBasis": "PER_SHARE", "nearStrike": false,
      "quote": { "symbol": "ZEXA", "price": "48.00", "source": "YAHOO", "quoteTime": "2026-12-28T15:45:00Z",
                 "quoteTimeLocal": "2026-12-28T10:45:00", "stale": false, "label": "ZEXA 48.00（12-28 10:45）" },
      "settlement": { "type": "ASSIGNMENT", "stockSide": "BUY", "cashToPay": "5000.00", "shares": 100,
                      "label": "若被指派：付 5,000.00，买入 100 股", "note": null },
      "coveredShares": null, "uncoveredContracts": null, "uncoveredShares": null, "availableShares": null,
      "uncoveredShortfallAt": null, "uncoveredShortfallAtLocal": null, "uncoveredShortfallHeldShares": null,
      "adjusted": false, "adjustmentLabel": null, "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 100,
      "deliverableCashPerContract": null, "deliverableCashPending": false,
      "expiresOnAdhocClosure": false, "adhocClosureEventName": null, "earlyCloseTime": null, "tags": [] },
    { "symbol": "QRTV", "expirationDate": "2027-01-15", "strike": "35", "optionType": "PUT", "…": "N8，见下表" }
  ],
  "upcoming": [
    { "symbol": "QRTV", "expirationDate": "2026-12-31", "strike": "32", "optionType": "CALL", "…": "N4，见下表" },
    { "symbol": "QRTV", "expirationDate": "2027-01-04", "strike": "30", "optionType": "PUT", "…": "N3，见下表" }
  ],
  "unjudged": { "total": 0, "noQuoteCount": 0, "quoteStaleCount": 0, "cashPendingCount": 0, "label": null }
}
```
省略的三行，字段同上（`tags` 都为 `[]`，覆盖字段都为 `null`）：

| 字段 | N8 | N4 | N3 |
|------|----|----|----|
| `direction` / `contracts` | `SHORT` / 1 | `LONG` / 1 | `SHORT` / 2 |
| `far` / `reasons[].code` | `true` / `IN_THE_MONEY` | `false` / 无 | `false` / 无 |
| `dte` / `remainingTradingDays` / `expiryFilter` | 18 / 13 / `null` | 3 / 3 / `"7"` | 7 / 4 / `"7"` |
| `statusLabel` | `18 天后到期（13 个交易日）` | `3 天后到期（3 个交易日）` | `7 天后到期（4 个交易日）` |
| `moneynessLabel` | `价内 2.00（5.71%）` | `价内 1.00（3.13%）` | `价外 3.00（10.00%）` |
| `quote.label` | `QRTV 33.00（12-28 10:45）` | 同左 | 同左 |
| `settlement.label` | `若被指派：付 3,500.00，买入 100 股` | `若行权：付 3,200.00，买入 100 股` | `若被指派：付 6,000.00，买入 200 股` |
| `settlement.note` | `null` | `到期时价内通常会被自动行权` | `null` |

**验收 8**（ZEXA 39.00，交割现金为空），X1 与普通合约不同的字段和 `unjudged`：
```json
{
  "contractLabel": "ZEXA1 2026-12-31 5 C",
  "reasons": [ { "code": "DELIVERABLE_CASH_PENDING", "label": "交割现金未定" } ],
  "moneyness": "OTM", "moneynessLabel": "每张价外 32.00（6.40%）", "difference": "32.00", "differencePercent": "6.40",
  "differenceBasis": "PER_CONTRACT", "nearStrike": false,
  "settlement": { "type": "ASSIGNMENT", "stockSide": "DELIVER", "cashToPay": null, "shares": 12,
                  "label": "若被指派：交出 12 股", "note": null },
  "adjusted": true, "adjustmentLabel": "调整后（每张 12 股 + 现金）", "deliverableSymbol": "ZEXA",
  "deliverableSharesPerContract": 12, "deliverableCashPerContract": null, "deliverableCashPending": true,
  "tags": [ { "code": "DELIVERABLE", "label": "按交割物" }, { "code": "DELIVERABLE_CASH_PENDING", "label": "交割现金未定" } ]
}
```
```json
{ "total": 2, "noQuoteCount": 0, "quoteStaleCount": 0, "cashPendingCount": 2,
  "label": "另有 2 个较远到期的空头未判断价内 / 价外：交割现金未定 2 个" }
```

### 验收数值核对

| 验收 | 情况 | `attention`（个数 = 角标） | `upcoming` | `unjudged.total` |
|------|------|------|------|------|
| 1、2 | 场景 D | N6、N2、N1、N8（4） | N4、N3（2） | 0 |
| 3 | QRTV 31.50 | N6、N2、N1、N3、N8（5）；N3 价外 1.50，1.50 ÷ 30 = 5% | N4 | 0 |
| 3 | QRTV 31.51 | N6、N2、N1、N8（4）；N3 价外 1.51，5.033…% 显示 5.03% | N4、N3 | 0 |
| 3 | ZEXA 48.50 | N6、N2、N1、N8（4）；N2 平值，N1 价内 1.50（3.00%） | N4、N3 | 0 |
| 4 | QRTV 35.00 | N6、N2、N1（3）；N8 平值，不返回 | N4、N3 | 0 |
| 4 | ZEXA 47.00 | N6、N2、N1、N8（4）；N5 平值，不返回 | N4、N3 | 0 |
| 4 | ZEXA 46.99 | N6、N2、N1、N5、N8（5）；N5 价内 0.01（0.02%） | N4、N3 | 0 |
| 5 | 12-28 14:00，报价 10:45（195 分钟前） | N6、N2、N1、N3、N8（5） | N4 | 1（过期：N5） |
| 5 | 12-29 08:00，早于 12-28 15:30 | N6、N2、N1、N3、N5、N8（6） | N4 | 0 |
| 5 | 刷新，报价 12-28 16:00 | N6、N2、N1、N5、N8（5）；N5 价外 1.00（2.13%） | N4、N3 | 0 |
| 6 | WOLV 没有报价 | N6、W1、N2、N1、N8（5） | N4、N3 | 1（没有报价：W2） |
| 6 | WOLV 手动 9.00 | N6、W1、N2、N1、N8、W2（6）；价内 1.00（10.00%） | N4、N3 | 0 |
| 7 | 乙，12-28 11:05 / 16:30 / 17:30 | N7（1），`今天到期` / `到期待确认` / `今天到期，待处理`；价外 3.00（6.67%） | — | 0 |
| 7 | 乙，12-29 09:00 | N7（1），`已过期 1 天，待处理` | — | 0 |
| 7 | 甲只有 N6，IXQZ 22.00，12-24 10:05 / 15:00 | N6（1），价外 2.00（10.00%），有提前收盘标签；15:00 时 13:00 ≥ 12:30，未过期 | — | 0 |
| 8 | ZEXA 39.00，V = 12 × 39 = 468，K × M = 500 | X1（1），每张价外 32.00（6.40%） | — | 2（现金：X2、X3） |
| 8 | ZEXA 42.00，V = 504 | X1、X2（2），每张价内 4.00（0.80%） | — | 1（现金：X3） |
| 8 | ZEXA 39.00，现金 5.00，V = 473 | X3（1），每张价内 27.00（5.40%） | X1，每张价外 27.00（5.40%） | 0 |
| 9 | 作废 N6 / 删除该作废 | N2、N1、N8（3）/ N6、N2、N1、N8（4） | N4、N3 | 0 |
| 10 | `ALL` | N6、N7、N2、N1、N8（5） | N4、N3 | 0 |
| 10 | 没有持仓的账户 | `[]`（0） | `[]` | 0，`label` `null` |

W1 / W2 = WOLV 2026-12-31 / 2027-01-15 10P。同一到期日 `WOLV` 排在 `ZEXA` 前、`QRTV` 后。

---

## 前端何时重新查询

| 时机 | 做法 |
|------|------|
| 期权、股票交易的新增 / 修改 / 删除，作废（含批量）、指派、行权，拆股、零股入账、交割现金、到期日调整 | 在 `refreshAfterChange` 加入本接口的 query key |
| 立即刷新、手动价设置 / 清除 | 在 `refreshQuotes` 加入本接口的 query key |
| 账户改名、新增 | 同其它带账户名的查询 |
| 切换账户 | key 含账户 id，自动重查 |
| 后台整点拉取、MCP 录入、跨过 16:00 / 17:30 / 午夜 | 每 5 分钟轮询（`refetchInterval` 300000）。项目默认关闭了窗口聚焦时重查，本查询应打开，因为浏览器标签页在后台时轮询会暂停 |

入金 / 出金、备注、展期关联不影响结果，跟着 `refreshAfterChange` 一起重查没有害处。

- **空状态**：请求成功且 `totalCount` 为 0。`unjudged.label` 不为 `null` 时照常显示。
- **失败**：最近一次请求（含轮询）失败时，卡片显示 `提醒加载失败`、角标显示 `!`，不继续显示旧数据。
- 点击一行：`expiryFilter` 有值时进入 `/positions?expiry={expiryFilter}`，否则 `/positions`。
- 前端不按 `dte`、`price` 等自行判断或计算，只用后端的分组、标签和文案。

---

## 实现要点（backend 自用，qa 参考）

- **包** `com.optionmgr.alert`（`domain` / `service` / `web`）。规则全部在 `domain`，不依赖 Spring：价内 / 价外、报价过期、分组与原因、未判断计数、文案各一处。
- **复用**：`OptionPositionService.currentPositions(scope.ids())`（持仓、DTE、剩余交易日、覆盖、临时休市、调整后合约，一次请求一个时钟读数）；`QuoteQueryService.book()` 的 `underlying(deliverableSymbol)`；`ExpirationTimes`（16:00 / 17:30）；`OptionPosition.DISPLAY_ORDER` + `AccountRows.sorted`；`AccountScope`。
- **不复用** `AdjustedContract.valuePerContract`：它在 0 处截断，得不到价外的差额。在 `AdjustedContract` 加一个返回交割物价值（未减行权价）的方法，原方法改为调用它，公式只有一处。
- **日历**：`TradingCalendar` 新增 `earlyClose(date)`（解析 `tradingHour`）、`closeTime(date)` 和 `lastClose(now)`。只有本功能使用，记账、16:20 拉取、补记窗口（FEAT-064）、Q141 顶部提示都不变。
- **阈值** 90 分钟用 `QuoteLabels.STALE_AFTER`；7 天、5%、30 分钟为 `domain` 常量，不做配置。
- **测试控制**：时钟和假行情同 FEAT-064「测试如何控制时钟与行情」，日历用 `POST /api/test-support/trading-calendar/fetch`（返回体要含 12-24 `09:30-13:00` 和 12-25）。
  - 示例的 `source` 是 `YAHOO`；`test` / `e2e` 默认数据源为 CBOE，除非切换。
  - 假报价的时间必须是场景中的报价时间（`2026-12-28T15:45:00Z`），不是拉取时间。
  - WOLV 不配置假响应即为"从未有报价"。
  - 验收 8 需要先记 8 : 1 合股生成 ZEXA1，所以丙账户还会有 ZEXA 股票（卖出 call 要求覆盖），不影响提醒的结果。

## 已知限制
- 交易日 09:30 到第一次拉取（约 10:00）之间，上一交易日的报价都算过期，近期空头会全部进入需关注，角标暂时变大，刷新后恢复。
- 报价时间是数据源给的最后成交时间。成交很少的标的即使刚拉取成功，也可能标"报价已过期"。
- 盘中手动价录入超过 90 分钟后也标"报价已过期"，指数期权的手动价同样如此。
- 调整后空头 put 的 `settlement.label` 只写付出的行权金额和买入股数，不写同时收到的交割现金；交割现金见 `adjustmentLabel`。
- 时间状态最多晚 5 分钟更新到页面。
