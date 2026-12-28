# FEAT-024 展期链

口径已定：Q350–Q353（全部 A），以及引用的 Q21 / Q255、Q193、Q200、Q213、Q217、Q239、Q333、FEAT-061。标的和账户名均为虚构，数字与需求场景 R 一致。

**兼容性一览**

| 项 | 变化 |
|----|------|
| `/api/option-rolls/**` | **新接口** 7 个：4 个 GET、3 个写 |
| 接受 `X-Account-Id: ALL` 的 GET | 新增 `GET /api/option-rolls/chains`（共 15 个） |
| `GET /api/audit-log` | `sideEffects[].field` 新取值 `rollLink`（修改 / 删除交易时移除的手动关联），见「审计」 |
| `PUT` / `DELETE /api/option-trades/{id}` | 请求、响应、错误不变；顺带移除失效的关联。关联**不会**使修改或删除被拒绝 |
| 新错误码 | `ROLL_LINK_INVALID`、`ROLL_LINK_NOT_FOUND`、`ROLL_SUGGESTION_CHANGED` |
| 数据库 | 迁移 V26（只加一个表） |
| 其它接口的字段和数字、MCP | 不变 |

| 接口 | 用途 | `ALL` |
|------|------|-------|
| `GET /api/option-rolls/chains` | 展期链（含明细） | 接受 |
| `GET /api/option-rolls/suggestions` | 可能的展期 | 400 `ALL_ACCOUNTS_NOT_SUPPORTED` |
| `GET /api/option-rolls/closes` | 手动关联：可选的平仓 | 同上 |
| `GET /api/option-rolls/closes/{closeTradeId}/opens` | 手动关联：该平仓可选的开仓 | 同上 |
| `POST /api/option-rolls/links` | 关联 | 400 `ALL_ACCOUNTS_READ_ONLY` |
| `DELETE /api/option-rolls/links/{closeTradeId}/{openTradeId}` | 取消关联 | 同上 |
| `POST /api/option-rolls/dismissals` | 不是展期 | 同上 |

请求头 `X-Account-Id` 的规则与错误同 FEAT-033 / FEAT-035，先于其它检查。金额都是 scale 2 的字符串，负数用 ASCII `-`，没有 `+` 号。

---

## 概念

- **关联** = 一对（平仓 BTC / STC，开仓 STO / BTO），来源 `AUTO`（自动，读取时按当前记录判断，不存储）或 `MANUAL`（用户保存）。
- **可关联**（需求规则 2）：同账户；同交割标的 `deliverableSymbol`；同 call / put；合约不同；BTC → STO、STC → BTO；开仓的美东日期 ≥ 平仓的美东日期；开仓不是该平仓在链中的上游。两端都不能是 `SPLIT_REMOVE` / `SPLIT_OPEN`。
- **已取消**：取消关联或"不是展期"后记住的一对，不再自动关联、不再提示；修改交易后仍记住，删除其中一笔交易时才清除。
- **链** 不存储，每次由当前记录推导。
- **上游** = 从该平仓沿"所选批次 → 关联到该批次的平仓 → …"往回能到达的开仓。

---

## `GET /api/option-rolls/chains`

| query 参数 | 规则 |
|------------|------|
| `status` | 可选，默认 `ALL`。`ALL`、`IN_PROGRESS`、`ENDED`（大小写敏感；空白视为没传） |

响应 `200 OK`：`asOfDate`（今天，美东）、`chains[]`（没有时 `[]`）。明细在 `rows[]` 里一次返回，没有单独的明细接口。

**排序**：`IN_PROGRESS` 在前，按最近到期日、`symbol`、链中最小开仓 id 升序；`ENDED` 按 `endedAt` 倒序，相同时按 `symbol`、最小开仓 id 升序。`ALL` 时所有账户一起排序，不合并；每条链与单账户查询逐字相同。

**`chains[]`**

| 字段 | 类型 | 说明 |
|------|------|------|
| `chainId` | string | 链的标识，见下 |
| `accountId` / `accountName` | number / string | 所属账户（当前名称），单账户也有值 |
| `symbol` | string | 交割标的（QFZ1 调整后合约的链为 `QFZ`） |
| `optionType` / `direction` | string | `CALL` / `PUT`；`SHORT`（BTC → STO）/ `LONG`（STC → BTO） |
| `status` | string | `IN_PROGRESS`（有未平批次，含已过期未处理）/ `ENDED` |
| `endReason` | string \| null | 最后一个批次怎样结束：`CLOSED` / `EXPIRED` / `ASSIGNED` / `EXERCISED`；进行中为 `null`。同一时间有几个时取交易 id 最大的 |
| `statusLabel` | string | `进行中`、`已结束 · 平仓`、`已结束 · 作废`、`已结束 · 被指派`、`已结束 · 行权` |
| `rollCount` | number | 展期次数，≥ 1 |
| `cumulativeNet` | string | 累计净收 |
| `realizedPnl` | string | 已实现，总有值 |
| `currentPnl` | string \| null | 当前盈亏。只有 `IN_PROGRESS` 且能计算时有值 |
| `currentPnlStatus` / `currentPnlLabel` | string \| null | 见「不能计算」。`ENDED` 时都为 `null` |
| `finalPnl` | string \| null | 最终盈亏，只有 `ENDED` 有值，= `cumulativeNet` = `realizedPnl` |
| `openContracts` | array | 未平合约，按到期日、行权价升序；`ENDED` 为 `[]` |
| `startedAt` / `startDate` | string | 链中最早开仓的时间 / 美东日期 |
| `endedAt` / `endDate` | string \| null | 最后一个批次结束的时间 / 美东日期；进行中为 `null` |
| `rows` | array | 明细，见「明细行」 |

恒等式：`cumulativeNet` = `realizedPnl` + 未平批次开仓净额之和。

**`chainId`**：`"R" + 链中最小的开仓交易 id`（原始 STO / BTO 的 id，不是 `SPLIT_OPEN`），如 `"R1"`。跨账户唯一，可直接作前端的 key 和展开状态。
- 不变：在链尾继续展期、修改金额 / 时间 / 备注、作废、指派、拆股及删除拆股。
- 会变：两条链合并（取较小的）；取消关联后拆成的后一段得到新标识；最小 id 的开仓不再属于该链。
- 不能用它查询或写入，写操作只用交易 id。

**`openContracts[]`**（同一合约的几个批次合为一项，只计本链的批次）

| 字段 | 说明 |
|------|------|
| `symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel` | 合约，格式同持仓接口；调整后合约为新代码，如 `QFZ1 2027-01-15 5 C` |
| `adjustmentLabel` | 调整后合约的说明（同 FEAT-062），普通合约为 `null` |
| `direction` / `contracts` | 方向 / 本链的未平张数 |
| `unrealizedPnl` | string \| null，本链批次的 `lots[].unrealizedPnl` 之和 |
| `unrealizedStatus` / `unrealizedLabel` | 与持仓行、批次相同（FEAT-048） |

**不能计算**（写法同 FEAT-048）

| `currentPnlStatus` | `currentPnlLabel` | `currentPnl` |
|------|------|------|
| `OK` | `null` | 有值 |
| `NO_QUOTE` | `无报价` | `null` |
| `EXPIRED_PENDING` | `已到期，待处理` | `null` |

任一未平合约不是 `OK`，整条链就不是 `OK`；两种原因都有时为 `EXPIRED_PENDING`。每个合约各自的原因在 `openContracts[]`。`cumulativeNet`、`realizedPnl` 总有值。

### 明细行 `rows[]`

按 `tradedAt`、`tradeId` 升序。

| `type` | `typeLabel` | 对应记录 `action` | `contracts` | `cashChange` | `realizedPnl` |
|--------|------|------|------|------|------|
| `OPEN` | `开仓` | `STO` / `BTO` | 该笔张数 | 该笔现金变动 | `null` |
| `CLOSE` | `平仓` | `BTC` / `STC` | 该笔张数 | 该笔现金变动 | 该笔已实现 |
| `SPLIT_ADJUSTMENT` | `拆股调整` | `SPLIT_REMOVE` | 本链批次的张数 | `"0.00"` | `"0.00"` |
| `EXPIRED` | `作废` | `EXP` | 本链批次的张数 | `"0.00"` | 本链批次的开仓净额 |
| `ASSIGNED` | `被指派` | `ASG` | 同上 | `"0.00"` | 同上 |
| `EXERCISED` | `行权` | `EXR` | 同上 | `"0.00"` | 同上 |

| 字段 | 类型 | 说明 |
|------|------|------|
| `tradeId` | number | 对应期权交易的 id，同一条链内唯一，可作行的 key。`SPLIT_OPEN` 不单独成行 |
| `type` / `typeLabel` / `action` | string | 见上表 |
| `tradedAt` / `tradedAtLocal` | string | 时间 / 美东 `YYYY-MM-DDTHH:mm:ss` |
| `symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel` | | 该记录的合约。拆股后的平仓是 `QFZ1 …`；`SPLIT_ADJUSTMENT` 是旧合约 |
| `adjustedContractLabel` / `splitRatio` | string \| null | 只有 `SPLIT_ADJUSTMENT` 有值：调整后合约、`合股 8 : 1` |
| `contracts` / `cashChange` / `realizedPnl` | | 见上表。指派 / 行权的股票现金不在这里 |
| `rollNumber` / `rollNetAmount` | number / string \| null | 第几次展期 / 该次净额。同一次的所有开仓、平仓行都带相同的值；没有关联的行为 `null`（第一笔开仓、收尾的平仓等） |
| `links` | array | 直接关联的对方，没有时 `[]`。平仓行列开仓，开仓行列平仓。每项：`tradeId`、`action`、`contractLabel`、`contracts`、`tradedAt`、`tradedAtLocal`、`source`（`AUTO` / `MANUAL`） |

- 平仓行 `links[]` 的每一项各有一个 `取消关联`：`DELETE …/links/{该行 tradeId}/{links[].tradeId}`。
- **展期编号**：由关联直接相连的一组平仓和开仓算 1 次。各组按组内最早平仓的时间（相同时按平仓 id）从 1 编号。`rollNetAmount` = 组内全部 `cashChange` 之和。
- 一条 `EXP` / `ASG` / `EXR` 平掉几条链的批次时，各链各有一行，只计自己的批次。

### 与现有接口的对应

| 展期链 | 现有接口 |
|--------|----------|
| `OPEN` / `CLOSE` 行 `cashChange` | `GET /api/option-trades/{id}` 的 `cashChange`（含手续费，收 +、付 −） |
| `CLOSE` 行 `realizedPnl` | 同一笔的 `realizedPnl`，也 = `GET /api/closed-trades` 该行 |
| `EXPIRED` / `ASSIGNED` / `EXERCISED` 行 `realizedPnl` | 该笔 `coveredLots[]` 中属于本链的批次之和；全部批次都在本链时 = 该笔 `realizedPnl`。不含股票盈亏 |
| 未平合约 `unrealizedPnl` | `GET /api/option-positions` 该合约中本链 `lots[].unrealizedPnl` 之和 |

### 错误

| 情况 | HTTP / code | `details` |
|------|------|------|
| `status` 不是上面的值 | 400 `BAD_REQUEST` | `status`：`状态只能是 ALL、IN_PROGRESS、ENDED` |

### 示例

场景 R 的交易 id 按下面假设：甲 `Z1`=1、`Z0`=2、`Z2`=3、`Z3`=4、`Z4`=5、`Z5`=6、`B1`–`B5`=7–11、`C1`=12、`C2`=13、`C3`=14、`C3b`=15、`C4`=16、`C5`=17、`C6`=18。账户甲 id 1，乙 id 2。

**验收 1**：甲，未做任何关联，`GET /api/option-rolls/chains`：
```json
{
  "asOfDate": "2026-12-28",
  "chains": [
    {
      "chainId": "R1", "accountId": 1, "accountName": "甲",
      "symbol": "ZEXA", "optionType": "CALL", "direction": "SHORT",
      "status": "IN_PROGRESS", "endReason": null, "statusLabel": "进行中",
      "rollCount": 2,
      "cumulativeNet": "244.75", "realizedPnl": "54.40",
      "currentPnl": "124.75", "currentPnlStatus": "OK", "currentPnlLabel": null, "finalPnl": null,
      "openContracts": [
        { "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "52", "optionType": "CALL",
          "contractLabel": "ZEXA 2027-01-15 52 C", "adjustmentLabel": null, "direction": "SHORT", "contracts": 1,
          "unrealizedPnl": "70.35", "unrealizedStatus": "OK", "unrealizedLabel": null }
      ],
      "startedAt": "2026-10-20T14:00:00Z", "startDate": "2026-10-20", "endedAt": null, "endDate": null,
      "rows": [
        { "tradeId": 1, "type": "OPEN", "typeLabel": "开仓", "action": "STO",
          "tradedAt": "2026-10-20T14:00:00Z", "tradedAtLocal": "2026-10-20T10:00:00",
          "symbol": "ZEXA", "expirationDate": "2026-11-20", "strike": "50", "optionType": "CALL",
          "contractLabel": "ZEXA 2026-11-20 50 C", "adjustedContractLabel": null, "splitRatio": null,
          "contracts": 1, "cashChange": "85.35", "realizedPnl": null,
          "rollNumber": null, "rollNetAmount": null, "links": [] },
        { "tradeId": 3, "type": "CLOSE", "typeLabel": "平仓", "action": "BTC",
          "tradedAt": "2026-11-18T15:00:00Z", "tradedAtLocal": "2026-11-18T10:00:00",
          "symbol": "ZEXA", "expirationDate": "2026-11-20", "strike": "50", "optionType": "CALL",
          "contractLabel": "ZEXA 2026-11-20 50 C", "adjustedContractLabel": null, "splitRatio": null,
          "contracts": 1, "cashChange": "-120.65", "realizedPnl": "-35.30",
          "rollNumber": 1, "rollNetAmount": "29.70",
          "links": [ { "tradeId": 4, "action": "STO", "contractLabel": "ZEXA 2026-12-18 52 C", "contracts": 1,
                       "tradedAt": "2026-11-18T15:05:00Z", "tradedAtLocal": "2026-11-18T10:05:00", "source": "AUTO" } ] },
        { "tradeId": 4, "type": "OPEN", "typeLabel": "开仓", "action": "STO",
          "tradedAt": "2026-11-18T15:05:00Z", "tradedAtLocal": "2026-11-18T10:05:00",
          "symbol": "ZEXA", "expirationDate": "2026-12-18", "strike": "52", "optionType": "CALL",
          "contractLabel": "ZEXA 2026-12-18 52 C", "adjustedContractLabel": null, "splitRatio": null,
          "contracts": 1, "cashChange": "150.35", "realizedPnl": null,
          "rollNumber": 1, "rollNetAmount": "29.70",
          "links": [ { "tradeId": 3, "action": "BTC", "contractLabel": "ZEXA 2026-11-20 50 C", "contracts": 1,
                       "tradedAt": "2026-11-18T15:00:00Z", "tradedAtLocal": "2026-11-18T10:00:00", "source": "AUTO" } ] },
        { "tradeId": 5, "type": "OPEN", "typeLabel": "开仓", "action": "STO",
          "tradedAt": "2026-12-16T15:00:00Z", "tradedAtLocal": "2026-12-16T10:00:00",
          "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "52", "optionType": "CALL",
          "contractLabel": "ZEXA 2027-01-15 52 C", "adjustedContractLabel": null, "splitRatio": null,
          "contracts": 1, "cashChange": "190.35", "realizedPnl": null,
          "rollNumber": 2, "rollNetAmount": "129.70",
          "links": [ { "tradeId": 6, "action": "BTC", "contractLabel": "ZEXA 2026-12-18 52 C", "contracts": 1,
                       "tradedAt": "2026-12-16T15:08:00Z", "tradedAtLocal": "2026-12-16T10:08:00", "source": "AUTO" } ] },
        { "tradeId": 6, "type": "CLOSE", "typeLabel": "平仓", "action": "BTC",
          "tradedAt": "2026-12-16T15:08:00Z", "tradedAtLocal": "2026-12-16T10:08:00",
          "symbol": "ZEXA", "expirationDate": "2026-12-18", "strike": "52", "optionType": "CALL",
          "contractLabel": "ZEXA 2026-12-18 52 C", "adjustedContractLabel": null, "splitRatio": null,
          "contracts": 1, "cashChange": "-60.65", "realizedPnl": "89.70",
          "rollNumber": 2, "rollNetAmount": "129.70",
          "links": [ { "tradeId": 5, "action": "STO", "contractLabel": "ZEXA 2027-01-15 52 C", "contracts": 1,
                       "tradedAt": "2026-12-16T15:00:00Z", "tradedAtLocal": "2026-12-16T10:00:00", "source": "AUTO" } ] }
      ]
    }
  ]
}
```

其它验收的主要数值（`—` 为 `null`）：

| 验收 | 链 | `chainId` | `statusLabel` | `rollCount` | `cumulativeNet` | `realizedPnl` | `currentPnl` | `finalPnl` | 每次净额 |
|---|---|---|---|---|---|---|---|---|---|
| 2（B2 → B3） | QRTV | `R7` | `已结束 · 被指派` | 1 | `80.05` | `80.05` | — | `80.05` | `19.70` |
| 3（全部关联后） | IXQZ | `R12` | `进行中` | 2 | `230.00` | `20.00` | `80.00` | — | `-90.00`、`140.00` |
| 5 | ZWLK | （X1 的 id） | `已结束 · 作废` | 1 | `85.05` | `85.05` | — | `85.05` | `29.70` |
| 7（取消 Z2 → Z3） | ZEXA | `R4` | `进行中` | 1 | `280.05` | `89.70` | `160.05` | — | `129.70` |
| 8（删除 C6） | IXQZ | `R12` | `已结束 · 平仓` | 1 | `20.00` | `20.00` | — | `20.00` | `-90.00` |

**验收 4** 的拆股调整行（QFZ 链；交易 id 仅为示意）：
```json
{ "tradeId": 22, "type": "SPLIT_ADJUSTMENT", "typeLabel": "拆股调整", "action": "SPLIT_REMOVE",
  "tradedAt": "2026-12-07T14:30:00Z", "tradedAtLocal": "2026-12-07T09:30:00",
  "symbol": "QFZ", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
  "contractLabel": "QFZ 2027-01-15 5 C", "adjustedContractLabel": "QFZ1 2027-01-15 5 C", "splitRatio": "合股 8 : 1",
  "contracts": 1, "cashChange": "0.00", "realizedPnl": "0.00", "rollNumber": null, "rollNetAmount": null, "links": [] }
```
场景 R 没有给 QFZ 的行情，这条链的 `currentPnl` 为 `null`、`currentPnlStatus` `NO_QUOTE`、`currentPnlLabel` `无报价`；`cumulativeNet` 仍为 `"55.05"`。

---

## `GET /api/option-rolls/suggestions`

没有任何关联的平仓，及其从平仓当天起 14 个自然日内（平仓日 + 14 天当天也算）可关联的开仓。不列：已取消的一对；已关联平仓的张数之和 ≥ 自身张数的开仓。没有候选的平仓不列。

响应 `200 OK`：`count`（平仓笔数，= `items` 长度）、`items[]`（平仓时间、id 升序），每项 `close` 和 `candidates[]`（开仓时间、id 升序）。两者都是**交易摘要**：`tradeId`、`action`、`tradedAt`、`tradedAtLocal`、`symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel`、`contracts`、`cashChange`。

验收 2（甲，未关联）：`count` 4，依次为 B2（候选 B3）、C2（C3、C3b）、C4（C6）、C5（C6）。第一项：
```json
{
  "count": 4,
  "items": [
    {
      "close": { "tradeId": 8, "action": "BTC", "tradedAt": "2026-11-16T15:00:00Z", "tradedAtLocal": "2026-11-16T10:00:00",
                 "symbol": "QRTV", "expirationDate": "2026-11-20", "strike": "45", "optionType": "PUT",
                 "contractLabel": "QRTV 2026-11-20 45 P", "contracts": 1, "cashChange": "-90.65" },
      "candidates": [
        { "tradeId": 9, "action": "STO", "tradedAt": "2026-11-24T15:00:00Z", "tradedAtLocal": "2026-11-24T10:00:00",
          "symbol": "QRTV", "expirationDate": "2026-12-18", "strike": "44", "optionType": "PUT",
          "contractLabel": "QRTV 2026-12-18 44 P", "contracts": 1, "cashChange": "110.35" }
      ]
    }
  ]
}
```
（示例省略其余 3 项。）

## `GET /api/option-rolls/closes`

手动关联第一步。列出至少还有一笔可关联且尚未关联的开仓的 BTC / STC，时间、id **倒序**，不限天数，含已取消的。

响应 `200 OK`：`{ "closes": [ 交易摘要 + "links" ] }`，没有时 `[]`。`links[]` 为该平仓现有的关联，格式同明细行的 `links[]`。

场景 R 甲：C5、C4、Z2、C2、B2（Z2 已自动关联 Z3，还可关联 Z4；Z5 只有 Z4 且已关联，不列）。

## `GET /api/option-rolls/closes/{closeTradeId}/opens`

手动关联第二步。响应 `200 OK`：`{ "closeTradeId": 13, "opens": [ … ] }`，列出该平仓全部可关联的开仓（含已平、已到期的），时间、id 升序；没有时 `[]`。每项 = 交易摘要，加：

| 字段 | 类型 | 说明 |
|------|------|------|
| `link` | string \| null | 与该平仓现有的关联：`AUTO` / `MANUAL` / `null`。不为 `null` 的显示为已关联，不需要再选 |
| `dismissed` | boolean | 这一对以前取消过，仍可关联回来 |

错误：交易不存在或属于其它账户 → 404 `NOT_FOUND`（`Option trade 99 not found`）；不是平仓 → 422 `ROLL_LINK_INVALID`（文案见下）。

---

## `POST /api/option-rolls/links`

为一笔平仓关联一笔或几笔开仓，**全部成功或全部不保存**。"关联所选"和"手动关联"都用它。
```json
{ "closeTradeId": 13, "openTradeIds": [14, 15] }
```

| 字段 | 规则（400 `VALIDATION_ERROR`） |
|------|------|
| `closeTradeId` | 必填，正整数：`请选择平仓` |
| `openTradeIds` | 必填，至少一项：`请至少选择一笔开仓`；每项为正整数：`开仓 id 必须是正整数`。重复的只算一次 |

- 是**追加**，不替换该平仓已有的手动关联。已经是 `MANUAL` 的一对不报错，保持不变。
- 该平仓当前有自动关联时，同时把它保存为手动关联，这样加选另一笔开仓不会使原来的自动关联消失。不想保留时先取消。
- 关联已取消的一对会清除取消记录。

响应 `200 OK`：`{ "closeTradeId": 13, "links": [ … ] }`，为该平仓保存后的全部关联，格式同明细行的 `links[]`。

**422 `ROLL_LINK_INVALID`**：`message` 为第一个问题（可直接显示），`details` 每笔不符合的开仓一项（`field` `openTradeIds[0]` …，`message` 为该笔的原因）；问题在平仓时 `field` 为 `closeTradeId`。每笔开仓按下列顺序检查，只报第一个：

| 情况 | 文案示例 |
|------|------|
| 任一端是拆股记录 | `拆股 / 合股生成的记录不能关联` |
| 平仓不是 BTC / STC | `只能从平仓（BTC / STC）关联到开仓` |
| 开仓不是 STO / BTO | `只能关联到开仓（STO / BTO）` |
| 标的不同 | `须同一标的：平仓是 IXQZ，开仓是 ZEXA` |
| call / put 不同 | `须同为 call / put：平仓是 put，开仓是 call` |
| 合约相同 | `开仓须是不同的合约（ZEXA 2026-12-18 52 C）` |
| 方向不一致 | `方向须一致：BTC 只能关联 STO，STC 只能关联 BTO` |
| 开仓较早 | `开仓不能早于平仓日期：平仓 2026-12-16，开仓 2026-11-02` |
| 开仓在上游 | `该开仓是这笔平仓之前的一环，不能关联` |

交易不存在或属于其它账户 → 404 `NOT_FOUND`，先于 422。

**验收 10**：`{"closeTradeId": 6, "openTradeIds": [2]}`（Z5 → Z0）：
```json
{
  "code": "ROLL_LINK_INVALID",
  "message": "开仓不能早于平仓日期：平仓 2026-12-16，开仓 2026-11-02",
  "status": 422,
  "path": "/api/option-rolls/links",
  "timestamp": "2026-12-28T15:00:00Z",
  "details": [ { "field": "openTradeIds[0]", "message": "开仓不能早于平仓日期：平仓 2026-12-16，开仓 2026-11-02" } ]
}
```
B2 → B5 为 `须同为 call / put：平仓是 put，开仓是 call`；C2 → Z4 为 `须同一标的：平仓是 IXQZ，开仓是 ZEXA`。

## `DELETE /api/option-rolls/links/{closeTradeId}/{openTradeId}`

取消一个关联（自动或手动），并记住这一对。响应 `204`。不影响该平仓的其它关联。

- 交易不存在或属于其它账户 → 404 `NOT_FOUND`。
- 当前没有这个关联（如页面过时）→ 422 `ROLL_LINK_NOT_FOUND`：`该关联已不存在，请刷新后重试`。

## `POST /api/option-rolls/dismissals`

"不是展期"。前端传该行**显示的全部候选**，所以页面打开后新出现的候选不会被误标。全部成功或全部不保存。请求体和 400 规则同 `POST …/links`。响应 `204`。
```json
{ "closeTradeId": 17, "openTradeIds": [18] }
```
- 每一对都必须是当前的提示或已经取消过，否则 422 `ROLL_SUGGESTION_CHANGED`：`可能的展期已变化，请刷新后重试`（`details` 为 `[]`）。
- 交易不存在或属于其它账户 → 404 `NOT_FOUND`。
- 以后新录入、符合条件的开仓仍会提示。

---

## 哪些 GET 会变

| 操作 | 会变 | 不变 |
|------|------|------|
| 关联、取消关联、不是展期 | 只有 `/api/option-rolls/**` 的 4 个 GET（链也包括 `ALL` 的结果） | 其它所有接口：交易、持仓、已平仓、盈亏汇总、按标的盈亏、现金、统计、总值历史、审计 |
| 期权交易的新增 / 修改 / 删除（含作废、指派、行权、批量作废）、拆股及删除、到期日调整、交割现金 | 原有的，加上 4 个 GET | |
| 行情刷新、手动价 / 手动 mark | 原有的，加上 `chains` | |
| 账户改名 | 原有的，加上 `chains` | |

前端把 4 个 GET 放在同一个 query key 前缀下，写操作成功后整体失效即可。

## 审计

关联、取消、"不是展期"不写审计，也不影响 `hasAuditLog`。`PUT` / `DELETE /api/option-trades/{id}` 移除的**手动**关联，每个在该次审计的 `sideEffects[]` 中占一项。自动关联的消失和取消记录的清除不列。

| 字段 | 值 |
|------|------|
| `tradeId` / `action` / `contractLabel` | 关联中的平仓 |
| `field` | `rollLink` |
| `before` / `after` | `STO #18 IXQZ 2027-01-15 32 C` / `—` |
| `text` | `移除展期关联 BTC #16 → STO #18 IXQZ 2027-01-15 32 C` |

验收 8 删除 C6，`sideEffects` 有两项（C4、C5）：
```json
[
  { "tradeId": 16, "action": "BTC", "contractLabel": "IXQZ 2026-12-18 31 C", "field": "rollLink",
    "before": "STO #18 IXQZ 2027-01-15 32 C", "after": "—", "text": "移除展期关联 BTC #16 → STO #18 IXQZ 2027-01-15 32 C" },
  { "tradeId": 17, "action": "BTC", "contractLabel": "IXQZ 2026-12-18 31 C", "field": "rollLink",
    "before": "STO #18 IXQZ 2027-01-15 32 C", "after": "—", "text": "移除展期关联 BTC #17 → STO #18 IXQZ 2027-01-15 32 C" }
]
```
按平仓时间、开仓时间排序，排在已有的连带变化之后。

---

## 实现要点（backend 自用，qa 参考）

**存储**：迁移 `V26__option_roll_link.sql`，新表 `option_roll_link`：`account_id`、`close_trade_id`、`open_trade_id`、`kind`（`MANUAL` / `DISMISSED`）、`created_at`；主键（平仓，开仓），外键到 `option_trade` / `account`，索引 `account_id`、`open_trade_id`。一对只有一行，所以关联与取消互相替换。不改已有表和行。`db/failing-migration/V26__simulated_failure.sql` 改名为 `V27__simulated_failure.sql` 并改注释；`MigrationVersions` 自动取最新版本，`/api/test-support/reset` 自动清空新表。

**代码**：新包 `com.optionmgr.roll`（`domain` / `repository` / `service` / `web`），推导全部在 `domain`，不依赖 Spring。

**推导**（每个账户一次读出全部期权交易、`option_close_lot`、调整后合约、`option_roll_link`，每个合约用 `ContractReplay` 重放一次）：
1. BTC / STC 的批次用 `option_close_lot` 的所选批次；EXP / ASG / EXR 没有存批次，用重放得到的 `CloseMatch.coveredLots`（FIFO，Q260）。
2. 批次的身份 = 原始开仓 id：`SPLIT_OPEN` 沿 `carried_from_trade_id` 换回原开仓。拆股明细行用 `SPLIT_REMOVE` 记录，其批次也来自重放。
3. 关联：先取手动，再算自动（一对一只看交易；平仓有手动关联、一对已取消或会成环时不用）。
4. 链 = 开仓与 BTC / STC 按"所选批次"和"关联"连成的连通块，保留至少有一个关联的。EXP / ASG / EXR / 拆股不参与连通，只附加到所属的链。一笔平仓同时平掉链外批次时，该批次也归入本链，否则恒等式不成立。
5. 未实现取 `UnrealizedValuationService.optionRow(…).lots()` 中对应批次，不另写公式。

**写操作**：持有 `CashLedgerService.lockAccount` 的账户锁，与交易写操作串行。`AccountRef` 参数已经拒绝 `ALL`。拆股锁定（`STOCK_SPLIT_LOCKED`）不限制关联，因为不改交易。

**修改 / 删除交易**（`OptionTradeEditService`）：
- 删除：删交易前先收集它的手动关联（写连带变化），再删它在 `option_roll_link` 的所有行（外键要求）。
- 修改：保存后按 `created_at` 顺序重新检查本账户的手动关联，不再可关联的删除，不记为取消。改平仓批次可能使别的关联成环，所以要查整个账户。
- `SideEffect` 新增 `ROLL_LINK` 字段常量和对应文案；审计页只显示 `text`，前端不用改。
- 拆股、删除拆股、到期日调整不会使手动关联失效，不用处理。

**测试**：时钟和行情同 FEAT-064 的方式，场景时钟 `2026-12-28T15:00:00Z`。验收 9 用关联前后的持仓、已平仓、盈亏汇总、现金、统计响应逐字比较。

## 已知限制
- 链的数字随交易修改实时变化，不保存历史。
- 同一天内有几次展期、且录入时间与实际先后相反时，编号按平仓时间，可能与直觉不同；金额不受影响。
