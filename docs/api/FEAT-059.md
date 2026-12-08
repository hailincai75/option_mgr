# FEAT-059 股票批次明细的每股成本

口径：Q88（每股值 4 位、HALF_UP、仅显示）、Q300（与 [FEAT-054.md](FEAT-054.md) `lot-choices` 的 `costPerShare` 同名、同一计算）、Q69 / Q87（剩余成本）。

**兼容性**：纯新增一个响应字段。无新端点、无新错误码、无迁移；请求、其它字段、其它接口都不变。

#### `GET /api/stock-positions`（`lots[]` 新增字段；单账户与 `X-Account-Id: ALL` 相同）

| 字段 | 类型 | 说明 |
|------|------|------|
| `positions[].lots[].costPerShare` | string | `remainingCost ÷ remainingShares`，HALF_UP 4 位小数，始终有值（不受有无报价影响），非负；成本 `0.00` → `"0.0000"`。仅显示，市值与盈亏仍用总额计算 |

所有批次类型（`BUY`、`TRANSFER_IN`、`ASSIGN_BUY`、`EXERCISE_BUY`）都有。

**批次的现价**没有新字段：用所属行的 `positions[].quote.price`（手动价、旧价规则见 [FEAT-016.md](FEAT-016.md)）；`null` 时显示 `无报价`（= 批次 `unrealizedLabel`）。

示例（验收 1：甲账户 ZZQ，现价 8.65；`…` 为省略的已有字段）：
```
GET /api/stock-positions
X-Account-Id: 1
```
```json
{
  "positionCount": 1,
  "positions": [
    {
      "accountId": 1, "accountName": "甲账户",
      "symbol": "ZZQ", "shares": 250, "coveredShares": 0, "availableShares": 250,
      "totalCost": "2200.65", "averageCost": "8.8026",
      "quote": { "symbol": "ZZQ", "price": "8.65", "manual": false, "…": "…" },
      "marketValue": "2162.50", "unrealizedPnl": "-38.15", "unrealizedPnlPercent": "-1.73",
      "unrealizedStatus": "OK", "unrealizedLabel": null,
      "lotCount": 2,
      "lots": [
        {
          "tradeId": 1, "type": "TRANSFER_IN",
          "tradedAt": "2026-10-01T04:00:00Z", "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01",
          "originalShares": 100, "remainingShares": 100,
          "originalCost": "950.00", "remainingCost": "950.00", "costPerShare": "9.5000", "note": null,
          "marketValue": "865.00", "unrealizedPnl": "-85.00", "unrealizedPnlPercent": "-8.95",
          "unrealizedStatus": "OK", "unrealizedLabel": null
        },
        {
          "tradeId": 2, "type": "BUY",
          "tradedAt": "2026-11-03T15:00:00Z", "tradedAtLocal": "2026-11-03T10:00:00", "tradeDate": null,
          "originalShares": 150, "remainingShares": 150,
          "originalCost": "1250.65", "remainingCost": "1250.65", "costPerShare": "8.3377", "note": null,
          "marketValue": "1297.50", "unrealizedPnl": "46.85", "unrealizedPnlPercent": "3.75",
          "unrealizedStatus": "OK", "unrealizedLabel": null
        }
      ]
    }
  ]
}
```

- **验收 2**（指定 S2 卖出 147 股）：S2 `remainingShares` 3、`remainingCost` `"25.01"`、`costPerShare` `"8.3367"`、`marketValue` `"25.95"`；S1 `costPerShare` 仍 `"9.5000"`。
- **验收 3**（手动价 9.00）：`quote.price` `"9.00"`、`quote.manual` `true`；两个批次 `costPerShare` 不变。
- **验收 4**（QXV 无报价）：`quote.price` `null`，S3 `costPerShare` `"12.5000"`、`marketValue` `null`、`unrealizedLabel` `"无报价"`。
- **验收 5**（`ALL`）：S1、S2 同上；乙账户 S4 `costPerShare` `"8.7500"`、`marketValue` `"692.00"`、`unrealizedPnl` `"-8.00"`。

**MCP**：`list_stock_positions` 按固定字段列表挑选批次字段，输出不变（规则 6）。
