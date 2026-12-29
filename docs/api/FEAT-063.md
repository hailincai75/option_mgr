# FEAT-063 盈亏汇总页显示当前未实现盈亏

> **FEAT-068 修订**：`realizedPlusUnrealized` 不变，不含股息、利息；累计盈亏取 `allTime.total.pnl`。见 [FEAT-068.md](FEAT-068.md)。

> **FEAT-069 修订**：新增 `allTime`，选了日期范围也给出全部时间的已实现 + 未实现（Q367）；`realizedPlusUnrealized` 的规则不变。见 [FEAT-069.md](FEAT-069.md)。

> **FEAT-067 修订**：新增 `accountFees` 和 `realizedPlusUnrealizedAfterFees`（扣除费用后合计）；`realizedPlusUnrealized` 不变，不含费用。见 [FEAT-067.md](FEAT-067.md)。

口径全部已定：Q339–Q342（全部按 A），以及引用的 FEAT-017（Q152–Q161）、FEAT-035（Q216 / Q222）、FEAT-062 规则 7、Q91。只读：**没有写操作、没有数据库迁移、没有新错误码、不改任何计算口径**。示例标的均为虚构（IXQZ、ZEXA、QRTV），数字与需求场景 U 一致（今天 2026-12-11 星期五，10:00 行情拉取成功）。

**兼容性一览**

| 接口 | 新增（兼容） | **行为变化** |
|------|-------------|-------------|
| `GET /api/pnl-summary` | 顶层新字段 `unrealized`（当前未实现快照，永不为 `null`）、`realizedPlusUnrealized`（`object \| null`） | — （已有字段、数字、参数、校验、错误、排序都不变） |
| 其它所有接口（含 `GET /api/positions/unrealized-summary`、持仓接口、首页、MCP） | — | — |

已有客户端忽略新字段即可。MCP `get_period_pnl` 只取 `startDate`、`endDate`、`closedCount`、`realizedPnlTotal`、`option`、`stock`（`take` 白名单），不受影响，不改 MCP。

---

## 设计：为什么扩展 `pnl-summary`，而不是让页面另取 `unrealized-summary`

- **同一次读取（需求"需要的数据"）**：规则 3 的"已实现 + 当前未实现"必须由后端相加，而且两部分最好出自同一次读取。若页面分别请求 `pnl-summary` 和 `unrealized-summary`，两次请求之间录入一笔平仓（如验收 7 的 BTC P1），已实现已经包含它而未实现还没去掉它（或相反），页面上的三个数就对不上；再另开一个"和"的接口也只是把这个问题搬过去。放进 `pnl-summary`，已实现、未实现和三个和在同一个请求、同一个只读事务、同一次时钟读取里算出。
- **复用同一套计算**：`unrealized` 由 FEAT-017 `unrealized-summary` 用的同一段代码算出（含 FEAT-035 `ALL` 的跨账户相加、FEAT-062 调整后合约按交割物 / 手动 mark 估值），所以数据未变时 `pnl-summary.unrealized` 除新增的行情时间外与 `GET /api/positions/unrealized-summary` 的响应逐字段相同，也就与持仓页顶部合计行相同（规则 1、验收 3、9）。
- **与 FEAT-023 当时的取舍**：FEAT-023 没有扩展 `pnl-summary`，理由是"带日期的汇总里出现与日期无关的数字"。本需求恰好要在这个页面同时显示两者，所以这里把与日期无关的部分放进一个单独的对象 `unrealized`，带自己的 `asOfDate` 和行情时间，不进入 `closedCount` / `realizedPnlTotal` / `bySymbol` / `byMonth` 中的任何一个；`bySymbol`、`byMonth` 仍然只有已实现（需求规则：两个表格不变）。
- **兼容**：只新增顶层字段，已有字段不变（MCP 正在解析）。
- **代价**：未实现随行情变化，页面在行情刷新、设置 / 清除手动 mark 时也要让盈亏汇总重新查询（见「刷新」）；已实现本来在这些时机不会变，多算一次已实现的成本很小（单用户、数据量小）。

---

## `GET /api/pnl-summary?startDate=&endDate=`（FEAT-008 / FEAT-040 扩展）

参数、校验、错误、`X-Account-Id`（含 `ALL`）规则都不变。已有字段（`startDate`、`endDate`、`closedCount`、`realizedPnlTotal`、`option`、`stock`、`bySymbol`、`byMonth`）的含义和数字不变。新增：

| 字段 | 类型 | 说明 |
|------|------|------|
| `unrealized` | object | 当前未实现快照（规则 1、2）。**不受 `startDate` / `endDate` 影响**；永不为 `null`。结构见下表 |
| `realizedPlusUnrealized` | object \| null | 已实现 + 当前未实现（规则 3）。只在 `startDate` 和 `endDate` **都没有**传（全部时间）时有值；传了其中任何一个（含只有开始或只有结束）为 `null`（Q339 A）。空串参数按现有规则视为没传（全空白按现有规则是 400 日期格式错误） |

**`unrealized`**（= FEAT-017 `unrealized-summary` 的响应 + 行情时间）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `asOfDate` | string | 美东今天（判断 `EXPIRED_PENDING` 用），同 `unrealized-summary.asOfDate` |
| `option` / `stock` / `total` | object | 三组合计，结构与 `unrealized-summary` 完全相同：`marketValue`、`unrealizedPnl`（string，scale 2，带符号）、`includedCount`、`noQuoteCount`、`expiredPendingCount`（number）。只计 `OK` 行；不受持仓页到期过滤影响（Q158）。`marketValue` 照旧给出，页面不显示（Q342 A） |
| `excludedLabel` | string \| null | 同 `unrealized-summary`：`N 个持仓无报价，未计入` / `M 个持仓已到期待处理，未计入` / `N 个持仓无报价、M 个持仓已到期待处理，未计入`；都为 0 时 `null` |
| `quotesLastSuccessAt` / `quotesLastSuccessAtLocal` | string \| null | 最近一次行情**成功拉取**的时间（UTC / 美东本地），= `GET /api/market-data/status` 的 `lastSuccessAt` / `lastSuccessAtLocal`（全系统一份，不分账户）；从未成功为 `null`，页面显示 `—`（Q341 A）。拉取失败时仍是上次成功时间 |

**`realizedPlusUnrealized`**（三个字符串，scale 2，带符号，后端算好，前端不相加，规则 6）：

| 字段 | 计算 |
|------|------|
| `option` | `option.realizedPnl` + `unrealized.option.unrealizedPnl` |
| `stock` | `stock.realizedPnl` + `unrealized.stock.unrealizedPnl` |
| `total` | `realizedPnlTotal` + `unrealized.total.unrealizedPnl`（恒等于 `option + stock`） |

被排除（无报价、已到期待处理）的持仓不计入，与 `unrealized.excludedLabel` 同时显示（规则 3）。

**账户**（规则 4）：单账户 = 该账户；`X-Account-Id: ALL` = 全部账户之和，与 `GET /api/positions/unrealized-summary`（`ALL`）相同，只有跨账户合计、没有按账户分列（Q340 A）；`realizedPlusUnrealized` 用同一请求里跨账户合并的已实现。

**一致性**（同一时刻、数据未变）：
- `unrealized` 除 `quotesLastSuccessAt*` 外 = `GET /api/positions/unrealized-summary` 的响应（同一账户或 `ALL`）。
- `unrealized.option` / `stock` 的 `unrealizedPnl` = 持仓页期权 / 股票持仓接口各 `OK` 行之和（FEAT-017），含 FEAT-062 调整后合约。
- 已有字段的一致性（与 `closed-trades` 的 `filteredRealizedPnlTotal` 等）不变。

**已知限制**：已实现与未实现在同一个只读事务内依次查询；本系统单用户、写操作很少，事务隔离级别下两次查询之间的并发写入理论上仍可能造成一次不一致，下一次请求即恢复（与 FEAT-017 已知限制同类，但不再跨两个 HTTP 请求）。

### 示例

**验收 1、2**：账户 A，全部时间（`GET /api/pnl-summary`，`X-Account-Id: 1`）。P1 ZEXA 2027-01-15 55C 开仓 410.00、mark 3.20 → 市值 −320.00、未实现 +90.00；P2 QRTV 45P 无报价；QRTV 股票 100 股成本 5,000.00、现价 52.00 → +200.00。
```json
{
  "startDate": null,
  "endDate": null,
  "closedCount": 2,
  "realizedPnlTotal": "-30.00",
  "option": { "closedCount": 1, "realizedPnl": "-180.00" },
  "stock": { "closedCount": 1, "realizedPnl": "150.00" },
  "bySymbol": [
    { "symbol": "IXQZ", "closedCount": 1, "realizedPnl": "150.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" } },
    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "-180.00",
      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
  ],
  "byMonth": [
    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-180.00",
      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
    { "month": "2026-11", "closedCount": 1, "realizedPnl": "150.00",
      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" } }
  ],
  "unrealized": {
    "asOfDate": "2026-12-11",
    "option": { "marketValue": "-320.00", "unrealizedPnl": "90.00", "includedCount": 1, "noQuoteCount": 1, "expiredPendingCount": 0 },
    "stock": { "marketValue": "5200.00", "unrealizedPnl": "200.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "total": { "marketValue": "4880.00", "unrealizedPnl": "290.00", "includedCount": 2, "noQuoteCount": 1, "expiredPendingCount": 0 },
    "excludedLabel": "1 个持仓无报价，未计入",
    "quotesLastSuccessAt": "2026-12-11T15:00:00Z",
    "quotesLastSuccessAtLocal": "2026-12-11T10:00:00"
  },
  "realizedPlusUnrealized": { "option": "-90.00", "stock": "350.00", "total": "260.00" }
}
```

**验收 4**：同一账户，`?startDate=2026-12-01&endDate=2026-12-11`：已实现 `closedCount` 1、`realizedPnlTotal` `"-180.00"`（`bySymbol` / `byMonth` 只有 ZEXA / 2026-12）；`unrealized` 与上例**完全相同**；`"realizedPlusUnrealized": null`。只传 `startDate` 或只传 `endDate` 也为 `null`。

**验收 5**（P1 mark 变为 2.50）：`unrealized.option.unrealizedPnl` `"160.00"`（市值 `"-250.00"`）、`total.unrealizedPnl` `"360.00"`；`realizedPlusUnrealized` `{ "option": "-20.00", "stock": "350.00", "total": "330.00" }`；已实现不变。

**验收 6**（P2 手动 mark 0.40）：`option` `{ "marketValue": "-360.00", "unrealizedPnl": "110.00", "includedCount": 2, "noQuoteCount": 0, … }`、`total.unrealizedPnl` `"310.00"`、`excludedLabel` `null`；`realizedPlusUnrealized` `{ "option": "-70.00", "stock": "350.00", "total": "280.00" }`。

**验收 7**（BTC P1 净额 320.00）：`closedCount` 3、`realizedPnlTotal` `"60.00"`、`option.realizedPnl` `"-90.00"`；`unrealized.option` `{ "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 1, … }`、`total.unrealizedPnl` `"200.00"`、`excludedLabel` `"1 个持仓无报价，未计入"`；`realizedPlusUnrealized` `{ "option": "-90.00", "stock": "350.00", "total": "260.00" }`（与验收 2 相同）。

**验收 8**：账户 B（P3 IXQZ 60P 开仓 150.00、mark 1.00）：已实现 0 笔 `"0.00"`；`unrealized.option` `{ "marketValue": "-100.00", "unrealizedPnl": "50.00", "includedCount": 1, … }`、`stock` 全 0、`total.unrealizedPnl` `"50.00"`、`excludedLabel` `null`；`realizedPlusUnrealized` `{ "option": "50.00", "stock": "0.00", "total": "50.00" }`。

`X-Account-Id: ALL`：
```json
{
  "startDate": null, "endDate": null,
  "closedCount": 2, "realizedPnlTotal": "-30.00",
  "option": { "closedCount": 1, "realizedPnl": "-180.00" },
  "stock": { "closedCount": 1, "realizedPnl": "150.00" },
  "bySymbol": ["…同账户 A…"],
  "byMonth": ["…同账户 A…"],
  "unrealized": {
    "asOfDate": "2026-12-11",
    "option": { "marketValue": "-420.00", "unrealizedPnl": "140.00", "includedCount": 2, "noQuoteCount": 1, "expiredPendingCount": 0 },
    "stock": { "marketValue": "5200.00", "unrealizedPnl": "200.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "total": { "marketValue": "4780.00", "unrealizedPnl": "340.00", "includedCount": 3, "noQuoteCount": 1, "expiredPendingCount": 0 },
    "excludedLabel": "1 个持仓无报价，未计入",
    "quotesLastSuccessAt": "2026-12-11T15:00:00Z",
    "quotesLastSuccessAtLocal": "2026-12-11T10:00:00"
  },
  "realizedPlusUnrealized": { "option": "-40.00", "stock": "350.00", "total": "310.00" }
}
```

**验收 9**（FEAT-062 验收 4 的账户，ZEXA1 5C 未实现 +13.80）：`unrealized.option.unrealizedPnl` 包含 `13.80`，与该账户 `GET /api/positions/unrealized-summary` 的 `option.unrealizedPnl` 相同。

**验收 10**（没有任何记录的账户，且从未拉取过行情）：
```json
{
  "startDate": null, "endDate": null,
  "closedCount": 0, "realizedPnlTotal": "0.00",
  "option": { "closedCount": 0, "realizedPnl": "0.00" },
  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
  "bySymbol": [], "byMonth": [],
  "unrealized": {
    "asOfDate": "2026-12-11",
    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "stock": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "total": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
    "excludedLabel": null,
    "quotesLastSuccessAt": null,
    "quotesLastSuccessAtLocal": null
  },
  "realizedPlusUnrealized": { "option": "0.00", "stock": "0.00", "total": "0.00" }
}
```
（拉取过行情时 `quotesLastSuccessAt*` 为最近一次成功时间，与账户无关。）

**已到期未处理**（边界）：该持仓计入 `expiredPendingCount`，`excludedLabel` 含"已到期待处理"，不计入 `unrealized` 和 `realizedPlusUnrealized`；作废后计入已实现（到期日所在月），提示消失。

错误：只有现有错误（日期格式 / 范围、账户），不变。

---

## 刷新（规则 7，给 frontend）
后端每次请求实时计算，无缓存。前端在以下时机让盈亏汇总（`pnl-summary`）重新查询：现有的所有写操作（已经如此），**另加**行情立即刷新、设置 / 清除手动 mark 或现价（与 `unrealized-summary` 失效的时机相同）。日期范围变化时 `unrealized` 不变、`realizedPlusUnrealized` 按是否带日期变为有值 / `null`，前端照响应显示，不自己相加。

## 后端实现要点（给 backend-dev 自己）
- `PnlSummaryController` 在同一个只读事务内取已实现汇总、`UnrealizedValuationService` 的账户合计（与 `unrealized-summary` 同一方法，`ALL` 同一路径）和行情状态的 `lastSuccessAt`（`MarketDataStatusEntity`，与 `GET /api/market-data/status` 同源）；`realizedPlusUnrealized` 的加法放在 domain（纯 Java）。
- 测试：domain 单元测试（三个和、Q339 的 `null` 规则）；Web 层覆盖验收 1、4–8、10 的数字，`unrealized` 与 `unrealized-summary` 逐字段相等（单账户、`ALL`、FEAT-062 调整后合约），只传一个日期也为 `null`，已有字段不变。
