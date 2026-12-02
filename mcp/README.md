# Option Manager MCP server（FEAT-053）

本机 MCP server，让另一个 Claude Code 项目（如 investment）在对话里把期权开仓 / 平仓**记进 Option Manager**。

> **只记账，不下单。** 这个 server 只调用本机 Option Manager 后端的现有 REST 接口（与网页录入完全相同），不连接任何券商、不产生任何真实订单。

- 传输：stdio（由 Claude Code 启动子进程），**不监听任何网络端口**
- 只包装现有接口，不做业务计算、不做业务校验；后端的错误原样返回
- 每次工具调用都重新连接后端：后端晚于 MCP server 启动、或中途重启，都不需要重启 MCP server

## 构建

需要 Node.js 22.12+。`dist/` 不进 git，**第一次使用前、以及每次更新代码后都要构建**：

```bat
cd mcp
npm install
npm run build
```

产物：`mcp\dist\index.js`。

其它脚本：`npm test`（单元测试，模拟 HTTP，不需要后端）、`npm run typecheck`。

## 使用前提

Option Manager 后端必须在运行（仓库根 `start.cmd`），默认地址 `http://localhost:8080`。
后端没运行时工具会返回：`Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd`。

## 在 investment 项目里登记（Q294）

在 investment 项目根目录新建或编辑 `.mcp.json`（项目范围），`args` 写本仓库 `mcp\dist\index.js` 的**绝对路径**（JSON 里反斜杠要写成 `\\`，也可以用 `/`）：

```json
{
  "mcpServers": {
    "option-manager": {
      "command": "node",
      "args": ["D:\\projects\\ai_side_projects\\option_mgr\\mcp\\dist\\index.js"],
      "env": {
        "OPTIONMGR_API_URL": "http://localhost:8080"
      }
    }
  }
}
```

然后在 investment 里重新打开 Claude Code 会话，第一次会询问是否启用项目里的 MCP server，选择启用。用 `/mcp` 可以看到 `option-manager` 及 4 个工具。

建议：**不要**把 `record_option_open` / `record_option_close` 加入自动允许（allow 列表），这样每次写入前都会出现工具调用确认（Q290）。两个只读工具可以自动允许。

如果想在所有项目都能用，也可以登记到用户范围（`claude mcp add --scope user ...`），内容相同。

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `OPTIONMGR_API_URL` | `http://localhost:8080` | 后端地址。**只允许 `localhost` / `127.0.0.1`**（http 或 https，可带端口，不能带路径、用户名密码）；其它地址时所有工具都返回配置错误，不发任何请求（Q292） |

## 工具

所有金额、行权价都用**字符串**（如 `"120.35"`、`"50"`），原样交给后端；传成数字会被拒绝（`金额请用字符串`）。
`tradedAtLocal` 是**美东**本地时间 `YYYY-MM-DDTHH:mm`，必填，没有默认值（Q288）。
`accountId` 是整数账户 id，先用 `list_accounts` 查（Q287）。

| 工具 | 后端接口 | 输入 | 成功时返回 |
|---|---|---|---|
| `list_accounts` | `GET /api/accounts` | 无 | `[{ "id", "name" }]`，顺序同后端 |
| `list_option_positions` | `GET /api/option-positions` | `accountId`；可选 `symbol`（大小写不敏感，在 MCP 里过滤） | 持仓数组，见下 |
| `record_option_open` | `POST /api/option-trades` | `accountId`、`symbol`、`expirationDate`、`strike`、`optionType`（`CALL`/`PUT`）、`action`（`STO`/`BTO`）、`contracts`、`netAmount`、`tradedAtLocal`；可选 `multiplier`、`note`、`allowDuplicate` | 后端交易表示（完整 JSON） |
| `record_option_close` | `POST /api/option-trades/closes` | `accountId`、合约四要素、`action`（`BTC`/`STC`）、`netAmount`、`tradedAtLocal`；可选 `lotTradeIds`（指定批次，`contracts` 可省略）、`contracts`（不带 `lotTradeIds` 时按 FIFO，必填）、`note`、`allowDuplicate` | 后端交易表示（含 `coveredLots`、`realizedPnl`、`frozenChange`） |

`list_option_positions` 每个持仓：`symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel`、`multiplier`、`direction`（`SHORT`/`LONG`）、`contracts`、`closeAction`（`BTC`/`STC`）、`closable`、`allowedCloseContracts`、`openingNetTotal`、`frozenCash`、`dte`、`expirationStatus`、`daysPastExpiration`、`remainingTradingDays`、`expiresOnAdhocClosure`（后端有就带），以及 `lots[]`：`tradeId`、`action`、`tradedAtLocal`、`remainingContracts`、`remainingNetAmount`、`remainingFrozen`、`closeDefault`、`note`。不带行情、Greeks、未实现盈亏。没有持仓时返回 `[]`。

### 失败时返回（`isError: true`）

| 情况 | 内容 |
|---|---|
| 后端 4xx / 5xx | JSON：`{"httpStatus": 422, "code": "...", "message": "中文原因", "status": 422, "path": "...", "timestamp": "...", "details": [...]}`（后端错误体原样，加 `httpStatus`）；5xx 另加 `hint`：`后端返回了意外的响应（HTTP 500），请查看后端日志` |
| 疑似重复（Q289） | JSON：`{"code": "DUPLICATE_SUSPECTED", "message": "疑似重复录入：本账户已有相同的记录（交易 id 2：…），本次没有录入。…allowDuplicate: true…", "existingTradeIds": [2], "existingTrades": [...]}` |
| 后端连不上 | 文本：`Option Manager 后端没有运行（<地址> 连不上），请先运行 start.cmd` |
| 后端超时（15 秒） | 文本：`Option Manager 后端没有响应（<地址> 超时），请确认后端正在运行（start.cmd）后重试` |
| 响应不是 JSON | 文本：`后端返回了意外的响应（HTTP 502，不是 JSON…）。请确认 <地址> 上运行的是 Option Manager 后端` |
| 地址配置无效 | 文本：`OPTIONMGR_API_URL 配置无效（<值>）：只允许 localhost 或 127.0.0.1。…` |
| 参数类型不对（schema） | MCP 输入校验错误，如 `金额请用字符串（如 "120.35"），不要用数字 at netAmount` |

### 防重复（Q289）

录入前用 `GET /api/option-trades` 查同账户、同合约、同方向、同张数、同净额（按数值比较）、成交时间在同一分钟（美东）的已有记录；有就拒绝并给出已有交易 id，不写入。确认是另一笔相同的交易时，传 `allowDuplicate: true` 跳过检查。
- 指定批次平仓没带 `contracts` 时不比较张数
- 查询本身被后端拒绝（如参数格式不对）时跳过检查，直接调用写接口，让后端返回它自己的错误

## 不提供

修改 / 删除、入金出金、作废 / 指派 / 行权、股票交易（Q291）；行情、Greeks、盈亏查询；dryRun（Q290）。这些请在 Option Manager 网页上做。
