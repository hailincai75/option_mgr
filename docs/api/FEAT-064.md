# FEAT-064 账户总值历史曲线

> **FEAT-068 修订**：股息、利息增加总值和累计盈亏，不改变 `netInvested`；Q346 中利息、股息的部分由此取代。见 [FEAT-068.md](FEAT-068.md)。

> **FEAT-069 修订**：`range` 新增 `LAST_12_MONTHS`；`CUSTOM` 可只填一端；`range` 非法和 `CUSTOM` 两端都不填的错误文案改变；新增字段 `period`。以下与此冲突的描述以 FEAT-069 为准。见 [FEAT-069.md](FEAT-069.md)。

> **FEAT-067 修订**：账户费用（`FEE`）减少总值和累计盈亏，不改变 `netInvested`；Q346 中杂费的部分由此取代。见 [FEAT-067.md](FEAT-067.md)。

口径已定：Q343–Q348（全部 A）、Q349（窗口内可更正手动值），以及引用的 Q26、Q57、Q149、Q152 / Q154、Q156、Q265 / Q271、Q318、Q334、FEAT-061、FEAT-062 规则 7。标的和账户名均为虚构，数字与需求场景 V 一致。

**兼容性一览**

| 项 | 变化 |
|----|------|
| `GET /api/account-value-history` | **新接口**（只读），接受 `X-Account-Id: ALL`（接受 `ALL` 的 GET 从 13 个变为 14 个） |
| 行情拉取（FEAT-016 / 052） | 新增"收盘价补记"（见「补记窗口」）。`POST /api/market-data/refresh`、`PUT /api/market-data/overrides/**` 的请求、响应、错误不变，只是在窗口内会顺带补上缺的收盘价，手动覆盖还可更正已记录的手动值（Q349） |
| 测试支持（`e2e`） | 新 `POST /api/test-support/market-data/catch-up`；`stored` 的 `closeSnapshots` 新增手动值字段 |
| 数据库 | 迁移 V25（只加列） |
| 其它接口、MCP | 不变；没有新错误码 |

---

## `GET /api/account-value-history`

请求头 `X-Account-Id`：账户 id 或 `ALL`（规则与错误同 FEAT-033 / FEAT-035，先于参数检查）。

| query 参数 | 规则 |
|------------|------|
| `range` | 可选，默认 `ALL`。`LAST_1_MONTH`、`LAST_3_MONTHS`、`THIS_YEAR`、`ALL`、`CUSTOM`（大小写敏感） |
| `startDate` / `endDate` | 只用于 `CUSTOM`，且两个都必填。美东日期 `YYYY-MM-DD`，两端都包含；可以是非交易日，也可以晚于今天 |

`range` 的实际起止（今天 = 后端时钟的美东日期）：

| `range` | 起 | 止 |
|---------|----|----|
| `LAST_1_MONTH` / `LAST_3_MONTHS` | 今天减 1 / 3 个月的同一日（该月没有这一日时取月末，如 05-31 → 04-30） | 今天 |
| `THIS_YEAR` | 今年 1 月 1 日 | 今天 |
| `ALL` | 账户第一条记录的日期（`X-Account-Id: ALL` 时取各账户中最早的）；没有记录为 `null` | 今天 |
| `CUSTOM` | `startDate` | `endDate` |

注意 `range=ALL`（全部时间）与 `X-Account-Id: ALL`（全部账户）是两回事。

### 响应 `200 OK`

| 字段 | 类型 | 说明 |
|------|------|------|
| `asOfDate` | string | 今天（美东） |
| `range` | string | 实际使用的 `range` |
| `startDate` / `endDate` | string \| null | 实际起止日期。只有 `range=ALL` 且没有任何记录时 `startDate` 为 `null` |
| `firstValuedDate` / `lastValuedDate` | string \| null | **全部历史**中第一个 / 最后一个有总值的日期，**不受所选范围影响**；从来没有总值时都为 `null` |
| `summary` | object | 所选范围的汇总，见下 |
| `points` | array | 所选范围内的每日点，日期升序；没有时 `[]` |

**`points[]`**

| 字段 | 类型 | `OK` / `ESTIMATED` | `GAP` |
|------|------|------|------|
| `date` | string | 交易日 | 交易日 |
| `status` | string | `OK` 正常 / `ESTIMATED` 估算 | `GAP` 缺口 |
| `totalValue` | string \| null | 总值 = `cash` + `stockMarketValue` + `optionMarketValue` | `null` |
| `cash` | string | 总现金，含冻结 | **有值** |
| `stockMarketValue` / `optionMarketValue` | string \| null | 市值，空头期权为负；没有持仓时 `"0.00"` | `null`（两个都为 `null`，即使只缺其中一个） |
| `netInvested` | string | 净投入 = 入金 − 出金 + 股票转入总成本 | **有值** |
| `cumulativePnl` | string \| null | 累计盈亏 = `totalValue` − `netInvested`，从账户第一条记录起累计 | `null` |
| `reasons` | array | `OK` 为 `[]`；`ESTIMATED` 至少一项 | 至少一项 |

金额均为 scale 2 的字符串，负数用 ASCII `-`，没有 `+` 号。

**哪些日期有点**
- 从账户第一条记录（资金、股票、期权任一种，美东日期）当天或之后的第一个交易日起，每个交易日一个点，含提前收盘日。周末和休市日**没有点**，也不算缺口。
- 今天：是交易日、时间 ≥ 16:20（美东），且该点不会是 `NO_CLOSE_RECORD` 缺口时才有点。即收盘价还没记到时，今天没有点而不是缺口；过了午夜仍没补到才显示为缺口（窗口内补上后变为正常点）。只有现金的账户 16:20 起就有今天的点。
- `X-Account-Id: ALL`：从最早的账户开始。账户在自己第一条记录之前按 0 计，不算缺口。

**全部账户的点**：每个金额 = 各账户之和。任一账户 `GAP` → 整个点 `GAP`；否则任一账户 `ESTIMATED` → `ESTIMATED`；否则 `OK`。`GAP` 时 `cash`、`netInvested` 仍为各账户之和。不按账户分列。

**`reasons[]`**（结构化；前端按 `code` 处理，`message` 可直接显示）

| 字段 | 类型 | 说明 |
|------|------|------|
| `code` | string | 见下表 |
| `accountId` / `accountName` | number / string | 涉及的账户（当前名称），单账户查询也有值 |
| `holding` | object \| null | 涉及的持仓；`NO_CLOSE_RECORD` 时为 `null` |
| `priceDate` | string \| null | 估算所用价格的美东日期，只有 `ESTIMATED_PRICE` 有值，且一定早于该点日期 |
| `message` | string | 中文说明，不含账户名 |

`holding`：`type`（`OPTION` / `STOCK`）、`symbol`、`expirationDate`、`strike`（string）、`optionType`（`CALL` / `PUT`）、`label`。期权的 `label` 形如 `ZEXA 2027-01-15 55C`，股票为 `ZEXA 股票`。股票的 `expirationDate`、`strike`、`optionType` 为 `null`。

| `code` | 出现在 | 含义 | `message` 示例 |
|--------|--------|------|----------------|
| `ESTIMATED_PRICE` | `ESTIMATED` | 用了之前的收盘价 | `ZEXA 2027-01-15 55C，用 2026-12-16 报价`；股票 `ZEXA 股票，用 2026-12-16 报价`；价格是手动值时末尾为 `手动价` |
| `NO_CLOSE_RECORD` | `GAP` | 账户当天有持仓，但当天没有收盘记录；每个账户一项 | `当天没有收盘记录` |
| `NO_PRICE` | `GAP` | 当天有收盘记录，但该持仓没有可用价格 | `QRTV 2027-01-15 40P，没有可用价格` |
| `EXPIRED_UNPROCESSED` | `GAP` | 该期权已过期（到期日 < 该日）未处理 | `ZEXA 2026-12-18 55C，已过期未处理` |

- `GAP` 点只列造成缺口的原因，不列同一天其它持仓的估算。`NO_CLOSE_RECORD` 时不再逐个列出缺价的持仓；`EXPIRED_UNPROCESSED` 可与它同时出现。
- 顺序：`accountId` 升序 → `NO_CLOSE_RECORD`、`EXPIRED_UNPROCESSED`、`NO_PRICE`、`ESTIMATED_PRICE` → 期权（持仓页顺序）→ 股票（标的升序）。

**`summary`**（"有总值的点" = `OK` 或 `ESTIMATED`）

| 字段 | 类型 | 说明 |
|------|------|------|
| `valuedCount` / `estimatedCount` / `gapCount` | number | 范围内有总值的点数（含估算）/ 估算点数 / 缺口数 |
| `latest` | object \| null | 范围内**最后一个有总值的点**：`date`、`status`、`totalValue`、`netInvested`、`cumulativePnl`，与 `points` 中该点相同。没有为 `null` |
| `rangePnl` | string \| null | 区间盈亏 = 范围内最后一个有总值的点的 `cumulativePnl` − 第一个的。有总值的点少于 2 个时为 `null` |
| `rangePnlFromDate` / `rangePnlToDate` | string \| null | 这两个点的日期；`rangePnl` 为 `null` 时也为 `null` |
| `breakdown`（FEAT-066 起） | object \| null | 区间盈亏的拆分，与 `rangePnl` 同时为 `null`；见 [FEAT-066.md](FEAT-066.md)。本文件的示例省略了它 |

**四张卡片**：总值、净投入、累计盈亏都取 `latest`，日期是 `latest.date`，即所选范围的**末端**。累计盈亏从账户第一条记录起算，所以改变起始日不改变它；自定义范围的结束日早于最新收盘日时，三个数字一起变为那一天的值。

### 错误

| 情况 | HTTP / code | `details` |
|------|------|-----------|
| 日期格式不对或日期不存在 | 400 `BAD_REQUEST` | `startDate` / `endDate`：`日期格式不正确（YYYY-MM-DD）`（同 FEAT-008） |
| `range` 不是上面的值 | 400 `BAD_REQUEST` | `range`：`范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、ALL、CUSTOM` |
| 开始晚于结束 | 400 `VALIDATION_ERROR` | `endDate`：`开始日期不能晚于结束日期`（同 FEAT-008） |
| `CUSTOM` 缺日期 | 400 `VALIDATION_ERROR` | `startDate`：`自定义范围需要开始日期`；`endDate`：`自定义范围需要结束日期` |
| 非 `CUSTOM` 却带了日期 | 400 `VALIDATION_ERROR` | `range`：`只有自定义范围可以指定开始 / 结束日期` |
| 账户请求头 | 同 FEAT-033 | `ACCOUNT_REQUIRED` / `BAD_REQUEST` / `ACCOUNT_NOT_FOUND` |

空白参数视为没传。先报全部 `BAD_REQUEST`，没有时再报 `VALIDATION_ERROR`（同 FEAT-031）。

### 示例

**验收 1、2**：测试甲，2026-12-16 16:20 记录后，`GET /api/account-value-history`：
```json
{
  "asOfDate": "2026-12-16",
  "range": "ALL",
  "startDate": "2026-12-14",
  "endDate": "2026-12-16",
  "firstValuedDate": "2026-12-14",
  "lastValuedDate": "2026-12-16",
  "summary": {
    "valuedCount": 3,
    "estimatedCount": 0,
    "gapCount": 0,
    "latest": { "date": "2026-12-16", "status": "OK", "totalValue": "29949.35", "netInvested": "29800.00", "cumulativePnl": "149.35" },
    "rangePnl": "-50.00",
    "rangePnlFromDate": "2026-12-14",
    "rangePnlToDate": "2026-12-16"
  },
  "points": [
    { "date": "2026-12-14", "status": "OK", "totalValue": "24999.35", "cash": "20149.35", "stockMarketValue": "5000.00",
      "optionMarketValue": "-150.00", "netInvested": "24800.00", "cumulativePnl": "199.35", "reasons": [] },
    { "date": "2026-12-15", "status": "OK", "totalValue": "25069.35", "cash": "20149.35", "stockMarketValue": "5100.00",
      "optionMarketValue": "-180.00", "netInvested": "24800.00", "cumulativePnl": "269.35", "reasons": [] },
    { "date": "2026-12-16", "status": "OK", "totalValue": "29949.35", "cash": "25149.35", "stockMarketValue": "4900.00",
      "optionMarketValue": "-100.00", "netInvested": "29800.00", "cumulativePnl": "149.35", "reasons": [] }
  ]
}
```

**验收 5**：12-17 只得到 ZEXA 50.00，55C 用 12-16 的 1.00。该点：
```json
{ "date": "2026-12-17", "status": "ESTIMATED", "totalValue": "30049.35", "cash": "25149.35", "stockMarketValue": "5000.00",
  "optionMarketValue": "-100.00", "netInvested": "29800.00", "cumulativePnl": "249.35",
  "reasons": [
    { "code": "ESTIMATED_PRICE", "accountId": 1, "accountName": "测试甲",
      "holding": { "type": "OPTION", "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "55", "optionType": "CALL", "label": "ZEXA 2027-01-15 55C" },
      "priceDate": "2026-12-16", "message": "ZEXA 2027-01-15 55C，用 2026-12-16 报价" }
  ] }
```
当天另买入从未有过报价的 QRTV 40P 时，该点为 `GAP`，`reasons` 只有一项：
```json
{ "code": "NO_PRICE", "accountId": 1, "accountName": "测试甲",
  "holding": { "type": "OPTION", "symbol": "QRTV", "expirationDate": "2027-01-15", "strike": "40", "optionType": "PUT", "label": "QRTV 2027-01-15 40P" },
  "priceDate": null, "message": "QRTV 2027-01-15 40P，没有可用价格" }
```

**验收 4、7**：12-17 没有收盘记录，`X-Account-Id: ALL` 的该点（测试乙单独查询时为 `OK`、`"3000.00"`）：
```json
{ "date": "2026-12-17", "status": "GAP", "totalValue": null, "cash": "28149.35", "stockMarketValue": null,
  "optionMarketValue": null, "netInvested": "32800.00", "cumulativePnl": null,
  "reasons": [
    { "code": "NO_CLOSE_RECORD", "accountId": 1, "accountName": "测试甲", "holding": null, "priceDate": null, "message": "当天没有收盘记录" }
  ] }
```

**验收 7**：全部账户 12-14 为 `totalValue` `"27999.35"`、`netInvested` `"27800.00"`、`cumulativePnl` `"199.35"`；12-16 为 `"32949.35"`、`"32800.00"`、`"149.35"`。

**验收 10**
- 自定义 `?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-16`：`points` 两个；`rangePnl` `"-120.00"`；`latest.cumulativePnl` `"149.35"`；`firstValuedDate` 仍为 `"2026-12-14"`。
- 只有 12-14 一个点：`latest.totalValue` `"24999.35"`，`valuedCount` 1，`rangePnl` 与两个日期为 `null`。
- 没有任何记录的账户：`startDate`、`firstValuedDate`、`lastValuedDate`、`latest`、`rangePnl` 为 `null`，三个计数为 0，`points` 为 `[]`。

---

## 价格规则（D = 该点的日期）

持仓 = 重放美东日期 ≤ D 的全部记录。每个持仓按顺序取价：

1. **已过期**（到期日 < D）→ `EXPIRED_UNPROCESSED`，不看价格。到期日当天照常估值。
2. **D 的收盘价** → 正常：D 的收盘记录中有手动值就用手动值；否则该记录的报价时间美东日期 = D，且按现有 mark 规则（Q139 / Q271）有值。
3. **当天没有收盘记录** → `NO_CLOSE_RECORD`。"有收盘记录"= 全系统至少有一条报价时间美东日期 = D 的自动收盘价；只有手动值不算。账户的全部持仓都由第 2 步得到价格时不受影响，如只持有带手动 mark 的指数期权。
4. **沿用** → `ESTIMATED_PRICE`：该持仓最近一次收盘价，价格日期在 D 之前 5 个交易日内（(价格日期, D] 中的交易日 ≤ 5）。只取收盘记录，不取盘中报价。自动报价的价格日期 = 报价时间的美东日期（收盘记录可能保留了前几天的报价，Q265）；手动值 = 所在收盘记录的日期。
5. 否则 → `NO_PRICE`。

任何步骤都不使用报价时间美东日期 > D 的自动报价。

- **市值取整**同 FEAT-017：每个账户的每个持仓先 HALF_UP 到分，空头取负，再相加。
- **调整后合约**（FEAT-062）：D 的手动 mark 优先；否则按交割物估值，标的价按上面的规则取。标的价是沿用的，则该合约也是估算，`holding` 为该合约，`priceDate` 为标的价的日期。不沿用以前的手动 mark。
- **拆股 / 合股**：收盘价按当天的原始口径保存，**永不复权**；股数也是重放到 D 的当天口径，两者一致。第 4 步**不跨拆股时点沿用**：账户在 (价格日期, D] 内有该标的的拆股记录时，拆股前的价格不可用。否则会用旧口径价格乘新股数。
- **到期日调整**（FEAT-043）：调整后历史记录的到期日也变了，所以查价时同时查调整前合约的收盘记录，历史点不会因此变成缺口。
- **待入账零股**不计市值（Q318）。

---

## 实现说明（backend 自用，qa 参考）

### 存储与迁移 `V25__close_price_manual_values.sql`
沿用 `underlying_quote_close` / `option_quote_close`（全系统一份，已有唯一键以 `snapshot_date` 开头，不加索引）。只加列：

| 表 | 新列 |
|----|------|
| `underlying_quote_close` | `manual_price DECIMAL(19,6)`、`manual_entered_at TIMESTAMP(6) WITH TIME ZONE` |
| `option_quote_close` | `manual_mark DECIMAL(19,6)`、`manual_entered_at TIMESTAMP(6) WITH TIME ZONE` |

- 都可为 `NULL`，各加一个约束：两列同时为空或同时有值。已有行不改，新列为 `NULL`（Q344：升级前的收盘报价直接可用）。
- 自动报价列本来就可为空，所以一行可以只有手动值（从未有报价的合约、指数期权、调整后合约）。
- 总值、市值、净投入、累计盈亏都**不落库**。
- `db/failing-migration/V25__simulated_failure.sql` 改名为 `V26__simulated_failure.sql`，并改其中注释；`MigrationVersions` 自动取最新版本。升级前自动备份同 Q60。

### 收盘记录的写入
- **16:20 `CLOSE`**：自动报价部分不变（FEAT-016 / 052，含保留的旧报价）。另外，为 D 的每个持仓写入本次 run **之后**仍有效的手动值（被有效自动报价替换掉的手动值不写）。指数期权、调整后合约也写。
- **某持仓"缺 D 的收盘价"**：D 没有该行，或该行既没有手动值、自动报价日期也不是 D（或没有 mark）。
- **补记**：只写缺的项。run 之后，自动报价的日期 = D 且有 mark → 写自动报价；否则有有效手动值 → 写手动值；否则，没有该行且有报价日期 < D 的已存报价时，按 `CLOSE` 的规则写入这个旧报价（只用于沿用）。已经不缺的项，补记不再改。这里的自动报价只算本次拉取成功、且数据源列出该合约的；盘中存下的旧报价不会因为一次失败的拉取变成收盘价。
- **更正手动值**（Q349）：窗口内用户重新设置的手动 mark / 手动价覆盖 D 已记录的手动值（含录入时间），09:30 起固定。D 已记录自动收盘价、没有手动值时，窗口内才设的手动值**不替换**它，只影响持仓页的当前值。
- **清除手动值**（`DELETE /api/market-data/overrides/**`）不改 D 已记录的手动值，窗口内也一样；更正请直接设新值。

### 补记窗口
窗口：最近一个交易日 D 的 16:20（含）到下一交易日 09:30（不含），美东，周末和假日也在窗口内。触发：

| 触发 | 行为 |
|------|------|
| 应用启动 | 不在 Q147 启动窗口时，后台执行一次 `catchUp()`，不阻塞启动 |
| 每小时 :05、:35（美东，每天） | `catchUp()`。睡眠唤醒后由下一次触发补上 |
| `POST /api/market-data/refresh` | 拉取范围不变；写入时把拉到的、D 缺的项补上 |
| `PUT /api/market-data/overrides/**` | 该项缺 D 的收盘价，或 D 记录的是手动值（Q349）时，同一事务里把手动值写入 D 的收盘记录 |

`QuoteFetchService.catchUp()`：
1. 不在窗口内 → 跳过。取 D 收盘时各账户的持仓（重放，不是当前持仓，所以 D 当天到期的合约过了午夜仍会尝试），找出缺项。
2. 只拉取有缺项的标的，并更新最新行情（与普通 run 相同）；不影响"立即刷新"的冷却。没有可拉取的标的但有可记的手动值时，只写手动值。
3. 标的拉取失败 → 下一次再试。标的拉取成功但数据源没有 D 的有效报价 → 内存中记下（D, 持仓），本窗口不再自动重试；重启后会再试一次。
4. "报价时间美东日期 = D"对自动报价总是检查，不看拉取时间。Yahoo 用 `regularMarketTime`，夜里和周末仍是 D。CBOE 用快照生成时间，过了午夜就不是 D，所以 `option-source=cboe` 时只有 D 当晚能补。

与 run / 手动覆盖共用现有的 `runLock` 和 `QuoteWriteLock`。

### 按日期重放与性能
- 新包 `performance/`（`web` / `service` / `domain`）；取价、每日合成、汇总、范围解析都放 `domain`，不依赖 Spring。
- 每个账户一次读出全部流水、入金出金、股票、期权记录、调整后合约、到期日调整。每个合约（`ContractReplay`）和标的（`StockReplay`）**只重放一次**，从各步得到"日期 → 日终持仓"的阶梯；现金和净投入为按日累加。然后按交易日扫一遍，不逐日重放全部历史。
- 日终 = 次日美东 00:00 之前。现金取流水 `amount` 之和。
- 收盘记录按日期范围两次查询（起始日往前多取 5 个交易日），不逐日查询。`firstValuedDate` / `lastValuedDate` 需要全部历史，所以总是计算全部历史再截取范围。
- 目标：3 年、10 个同时持仓、单次请求 1 秒以内。用测试数据量一次，不缓存。
- 市值调用 FEAT-017 / 062 现有的估值代码，不另写公式。

### 一致性（可用于测试）
最新一个 `OK` 点，在其后没有新记录、行情未变时：`cumulativePnl` = `GET /api/pnl-summary` 不带日期的 `realizedPlusUnrealized.total`（单账户与 `ALL` 都成立）；`cash` = 现金汇总的 `totalCash`。例外：有待入账零股时相差零股成本。

### 测试如何控制时钟与行情
不访问真实数据源；`test` / `e2e` profile 没有定时和启动拉取，下面的步骤由测试显式触发。

| 需要 | 后端测试（`test`） | E2E（`e2e`） |
|------|------|------|
| 时钟 | 现有 `MutableClock` | `PUT /api/test-support/clock` |
| 假行情 | 现有 `InMemoryQuoteTransport`（`optionmgr.quotes.transport=in-memory`） | `PUT /api/test-support/market-data/sources` |
| 16:20 记录 | 时钟设为 D 16:20，`QuoteFetchService.tick()` | `POST /api/test-support/market-data/tick` |
| 启动 / 定时补记 | `QuoteFetchService.catchUp()` | `POST /api/test-support/market-data/catch-up` |
| 应用没运行 | 不调用 `tick()` / `catchUp()`，直接把时钟移过去 | 同左 |
| 查看收盘记录 | 直接查表 | `GET /api/test-support/market-data/stored` |

- 16:20 美东在 12 月 = `21:20:00Z`。
- **假报价的时间必须与 D 一致**，否则不算 D 的收盘价：CBOE 的 `timestamp`（美东本地）、Yahoo 的 `regularMarketTime`、Finnhub 的 `t`。
- 验收 5（只得到股价）：假 CBOE 返回 ZEXA 50.00，`options` 里不放 55C。
- 验收 4：12-17 不触发任何拉取；12-18 10:00 `catchUp()` 应返回 `OUTSIDE_WINDOW`。
- 验收 9：用 Flyway `target=24` 建库，插入记录和收盘报价，再升级（做法同 `MigrationV19YahooQuotesTest`）。

**新** `POST /api/test-support/market-data/catch-up`：无请求体，不要求 `X-Account-Id`，在当前时钟执行一次 `catchUp()`。
```json
{ "ran": true, "date": "2026-12-17", "skipReason": null, "results": [ { "…": "同 refresh 的 results[]" } ], "status": { "…": "同 /status" } }
```
`ran: false` 时 `results` 为 `[]`；只写了手动值时 `ran: true`、`results` 为 `[]`。`ran: false` 时 `skipReason` 为 `OUTSIDE_WINDOW`（`date` 为 `null`）或 `NOTHING_MISSING`（没有缺项，或缺项都已试过，`date` 为 D）。Java 返回值为同名字段的 `CatchUpOutcome`（没有 `status`）。

`GET …/stored`：`closeSnapshots[].underlyings[]` 新增 `manualPrice`、`manualEnteredAt`；`closeSnapshots[].contracts[]` 新增 `manualMark`、`manualEnteredAt`（没有为 `null`）。`POST /api/test-support/reset` 另外清空 `catchUp()` 的内存记录。`tick` 的行为和 `skipReason` 不变。

---

## 已知限制
- 估算、缺口只取决于收盘记录；盘中 10:00–16:00 的报价不单独保存，所以 15:00 关机且过窗口才开机的日子仍是缺口（验收 4）。
- D 当天到期的合约，过了午夜"立即刷新"不会拉取它（Q150 不变），只由 `catchUp()` 尝试，且数据源可能已经没有该合约。
- 窗口内清除手动值，D 已记录的手动值仍保留（Q349 只涉及重新设置）。
- D 已记录自动收盘价后，不能用手动值更正那一天。
- 拆股录入前，新口径价格会乘旧股数；录入后自动改正。
- 账户之间没有共同的写入快照：查询期间并发写入可能造成一次不一致，下一次请求恢复。
