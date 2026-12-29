# Option Manager MCP server（FEAT-053、FEAT-055 – FEAT-058、FEAT-060、FEAT-070 – FEAT-072）

本机 MCP server，让另一个 Claude Code 项目（如 investment）在对话里把期权开仓 / 平仓、被指派 / 行权 / 到期作废、股票买入 / 卖出 / 转入、拆股 / 合股与零股现金、到账的股息和利息**记进 Option Manager**，并刷新报价、查看未实现盈亏、当月 / 本季 / 今年的盈亏、到期和指派提醒、期权展期链、账户历史表现、交易和平仓记录、现金和资金流水、按标的的盈亏和股息。

> **只记账和查看，不下单。** 这个 server 只调用本机 Option Manager 后端的现有 REST 接口（与网页录入完全相同），不连接任何券商、不产生任何真实订单。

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

### 更新后

更新代码后工具不会自动变化，需要：

1. 重新构建：`cd mcp && npm install && npm run build`（覆盖 `dist\`，登记内容不用改）
2. 让客户端重新启动 MCP server：
   - **Claude Desktop**：完全退出再打开（从系统托盘图标退出；只关窗口不够）
   - **Claude Code**：开一个新会话（已打开的会话仍在用旧版本）

其它脚本：`npm test`（单元测试，模拟 HTTP，不需要后端）、`npm run typecheck`。

## 使用前提

Option Manager 后端必须在运行（仓库根 `start.cmd`），默认地址 `http://localhost:8080`。
后端没运行时工具会返回：`Option Manager 后端没有运行（http://localhost:8080 连不上），请先运行 start.cmd`。

## 登记

登记的地方取决于在哪里用，两处互不相通，都要用就各登记一次：

| 在哪里用 | 登记在哪里 |
|---|---|
| Claude Code 项目 | 项目根的 `.mcp.json`，或用 `claude mcp add` 命令 |
| Claude Desktop 的普通聊天 | `claude_desktop_config.json`（Claude Desktop：设置 → 开发者 → 编辑配置） |

### Claude Code：在 investment 项目里登记（Q294）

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

然后在 investment 里重新打开 Claude Code 会话，第一次会询问是否启用项目里的 MCP server，选择启用。用 `/mcp` 可以看到 `option-manager` 及 26 个工具。

建议：**不要**把写工具（`record_` 开头的 11 个，以及 `set_adjusted_option_cash`）加入自动允许（allow 列表），这样每次写入前都会出现工具调用确认（Q290）。被指派、行权、作废尤其如此：记错后不能修改，也不能用 MCP 删除。13 个只读工具（`list_` 开头的 6 个、`get_` 开头的 6 个、`preview_stock_split`）可以自动允许。`refresh_quotes` 不改交易，但会用自动报价替换手动价，是否自动允许由你决定。

如果想在所有项目都能用，也可以登记到用户范围（`claude mcp add --scope user ...`），内容相同。

### Claude Desktop 的普通聊天

在 `claude_desktop_config.json` 的 `mcpServers` 里加入与上面相同的 `option-manager` 一项（已有其它 server 时保留它们），然后完全退出并重新打开 Claude Desktop。普通聊天不读 `.mcp.json`。

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `OPTIONMGR_API_URL` | `http://localhost:8080` | 后端地址。**只允许 `localhost` / `127.0.0.1`**（http 或 https，可带端口，不能带路径、用户名密码）；其它地址时所有工具都返回配置错误，不发任何请求（Q292） |

## 工具

所有金额、行权价都用**字符串**（如 `"120.35"`、`"50"`），原样交给后端；传成数字会被拒绝（`金额请用字符串`）。
`tradedAtLocal` 是**美东**本地时间 `YYYY-MM-DDTHH:mm`（可带秒），必填，没有默认值（Q288）。
`accountId` 是整数账户 id，先用 `list_accounts` 查（Q287）。

| 工具 | 后端接口 | 输入 | 成功时返回 |
|---|---|---|---|
| `list_accounts` | `GET /api/accounts` | 无 | `[{ "id", "name" }]`，顺序同后端 |
| `list_option_positions` | `GET /api/option-positions` | `accountId`；可选 `symbol`（大小写不敏感，在 MCP 里过滤） | 持仓数组，见下 |
| `record_option_open` | `POST /api/option-trades` | `accountId`、`symbol`、`expirationDate`、`strike`、`optionType`（`CALL`/`PUT`）、`action`（`STO`/`BTO`）、`contracts`、`netAmount`、`tradedAtLocal`；可选 `multiplier`、`note`、`allowDuplicate` | 后端交易表示（完整 JSON） |
| `record_option_close` | `POST /api/option-trades/closes` | `accountId`、合约四要素、`action`（`BTC`/`STC`）、`netAmount`、`tradedAtLocal`；可选 `lotTradeIds`（指定批次，`contracts` 可省略）、`contracts`（不带 `lotTradeIds` 时按 FIFO，必填）、`note`、`allowDuplicate` | 后端交易表示（含 `coveredLots`、`realizedPnl`、`frozenChange`） |
| `record_option_assignment` | `POST /api/option-trades/assignments` | `accountId`、合约四要素、`contracts`、`assignmentDate`（美东日期）；可选 `assignmentFee`、`selectedLots`（仅 call，`[{"tradeId": 2, "shares": 100}]`，不带 = FIFO）、`note`、`allowDuplicate` | 后端交易表示（结果在 `assignment`） |
| `record_option_exercise` | `POST /api/option-trades/exercises` | `accountId`、合约四要素、`contracts`、`exerciseDate`（美东日期）；可选 `exerciseFee`、`selectedLots`（仅 put）、`note`、`allowDuplicate` | 后端交易表示（结果在 `exercise`） |
| `record_option_expiration` | `POST /api/option-trades/expirations/batch` | `accountId`、`positions`（至少 1 项，每项为合约四要素和 `contracts`）；没有日期、备注、`allowDuplicate` | `count`、`realizedPnlTotal`、`frozenChangeTotal`、`expirations[]` |
| `list_stock_positions` | `GET /api/stock-positions` | `accountId`；可选 `symbol`（大小写不敏感，在 MCP 里过滤） | 股票持仓数组，见下 |
| `record_stock_buy` | `POST /api/stock-trades`（`BUY`） | `accountId`、`symbol`、`shares`、`amount`（实付总额）、`tradedAtLocal`；可选 `note`、`allowDuplicate` | 后端股票记录（完整 JSON） |
| `record_stock_sell` | `POST /api/stock-trades`（`SELL`） | `accountId`、`symbol`、`amount`（实收总额）、`tradedAtLocal`；可选 `selectedLots`（`[{"tradeId": 2, "shares": 100}]`，指定批次，`shares` 可省略）、`shares`（不带 `selectedLots` 时按 FIFO，必填）、`note`、`allowDuplicate` | 后端股票记录（含 `lotMode`、`soldLots`、`soldCost`、`realizedPnl`） |
| `record_stock_transfer_in` | `POST /api/stock-trades`（`TRANSFER_IN`） | `accountId`、`symbol`、`shares`、`amount`（总成本）、`tradeDate`（美东日期 `YYYY-MM-DD`，没有时间）；可选 `note`、`allowDuplicate` | 后端股票记录（`cashChange` 为 `"0.00"`） |
| `refresh_quotes` | `POST /api/market-data/refresh` | 无 | `message` 加后端的 `performed`、`reason`、`results[]`、`status`，见"刷新报价与查看盈亏" |
| `get_unrealized_pnl` | `GET /api/positions/unrealized-summary`、`/api/option-positions`、`/api/stock-positions`、`/api/market-data/status` | `accountId` | 合计、每个持仓的价格 / 市值 / 未实现盈亏、行情状态，见"刷新报价与查看盈亏" |
| `get_period_pnl` | `GET /api/accounts`（或 `/api/accounts/{id}`）、`/api/dashboard`（只取 `asOfDate`）、`/api/pnl-summary`、`/api/positions/unrealized-summary` | 可选 `accountId`；不传 = 所有账户 | 每个账户三个周期的已实现盈亏和当前未实现盈亏快照，见"按月 / 季 / 年查看盈亏" |
| `preview_stock_split` | `POST /api/stock-splits/preview` | `accountId`、`symbol`、`effectiveDate`（美东生效日）、`ratioOld`、`ratioNew`（整数，旧 : 新）；可选 `adjustedOptions`（`[{expirationDate, strike, optionType, newSymbol}]`） | 后端拆股明细（完整 JSON：调整前 / 后股数、零股、每批调整、受影响期权 `options[]`），不写入 |
| `record_stock_split` | `GET /api/stock-trades`（查重）+ `POST /api/stock-splits` | 同试算；有受影响期权时 `adjustedOptions` 必填；可选 `note`、`allowDuplicate` | 后端 `SPLIT` 股票记录（含 `split.fraction` 待入账零股、`split.options[]` 期权移除与结转） |
| `record_fractional_cash` | `POST /api/stock-splits/{fractionId}/fraction-cash` | `accountId`、`fractionId`（= `pendingFractions[].splitTradeId`）、`amount`（到账总额）、`cashDate`（美东到账日期）；可选 `note` | 后端 `FRACTION_CASH` 股票记录（`amount`、`soldCost`、`realizedPnl`、`cashChange`） |
| `set_adjusted_option_cash` | `PUT /api/adjusted-contracts/deliverable-cash` | `accountId`、调整后合约四要素（`symbol` 为新代码，如 `ZEXA1`）、`cashPerContract`（字符串） | 后端调整后合约（交割标的、每张股数、每张现金、`deliverableCashPending`、`adjustmentLabel`） |
| `record_cash_income` | `GET /api/cash/ledger`（查重）+ `POST /api/cash/transfers` | `accountId`、`type`（`DIVIDEND` 股息 / `INTEREST` 利息）、`amount`（实际到账，正数）、`receivedAtLocal`（到账时间，美东 `YYYY-MM-DDTHH:mm`）；可选 `symbol`（只用于股息）、`note`、`allowDuplicate` | 后端资金记录（`id`、`type`、`symbol`、`amount`、`occurredAtLocal` 等） |
| `get_expiration_alerts` | `GET /api/expiration-alerts` | 可选 `accountId`；不传 = 所有账户 | 每个账户需关注的和 7 天内到期的期权，见"到期提醒、展期链、账户表现" |
| `list_roll_chains` | `GET /api/option-rolls/chains`、`/suggestions` | 可选 `accountId`、`status`（`IN_PROGRESS` 默认 / `ENDED` / `ALL`）、`symbol`、`includeRows`、`page`、`size` | 每个账户的展期链和可能的展期 |
| `get_account_performance` | `GET /api/account-value-history` | 可选 `accountId`、`range`（默认 `ALL`）、`startDate` / `endDate`（只用于 `CUSTOM`）、`includeDaily`、`page` / `size`（只用于每日数据） | 每个账户的总值、净投入、区间盈亏和来源 |
| `list_trades` | `GET /api/option-trades` 或 `GET /api/stock-trades` | `kind`（`OPTION` / `STOCK`）；可选 `accountId`、`symbol`、`actions`、`startDate` / `endDate`、`page` / `size`；只用于期权的 `expirationDate`、`strike`、`optionType` | 每个账户的交易记录 |
| `list_closed_trades` | `GET /api/closed-trades` | 可选 `accountId`、`type`、`symbol`、`startDate` / `endDate`、`page` / `size` | 每笔平仓的结果，以及全部符合条件的笔数和盈亏合计 |
| `get_cash_ledger` | `GET /api/cash/summary` + `GET /api/cash/ledger` | 可选 `accountId`、`types`（默认不含 `TRADE`）、`startDate` / `endDate`、`page` / `size` | 现在的总现金、冻结、可用，以及资金流水 |
| `get_pnl_by_symbol` | `GET /api/pnl-summary` | 可选 `accountId`、`range`（默认 `ALL`）、`startDate` / `endDate`（只用于 `CUSTOM`） | 每个标的的已实现盈亏和股息，以及账户的股息、利息、费用 |

`list_option_positions` 每个持仓：`symbol`、`expirationDate`、`strike`、`optionType`、`contractLabel`、`multiplier`、`direction`（`SHORT`/`LONG`）、`contracts`、`closeAction`（`BTC`/`STC`）、`closable`、`allowedCloseContracts`、`openingNetTotal`、`frozenCash`、`dte`、`expirationStatus`、`daysPastExpiration`、`remainingTradingDays`、`expiresOnAdhocClosure`（后端有就带），记录到期结果用的 `expiryPending`、`expirable`、`expiryContracts`、`assignable`、`assignChoices`、`assignmentDateMax`、`exercisable`、`exerciseChoices`、`exerciseDateMax`，FEAT-060 起还有 `averageNetPerContract` 和调整后合约的 `adjusted`、`adjustedContractId`、`adjustmentLabel`、`deliverableSymbol`、`deliverableSharesPerContract`、`deliverableCashPerContract`、`deliverableCashPending`（交割现金未定）、`splitRatioLabel`、`splitEffectiveDate`、`valuationSource`、`valuationLabel`，以及 `lots[]`：`tradeId`、`action`（结转批次为 `SPLIT_OPEN`）、`tradedAtLocal`、`remainingContracts`、`remainingNetAmount`、`remainingFrozen`、`closeDefault`、`note`、`carriedFrom`（结转批次的原开仓批次）。不带行情、Greeks、未实现盈亏。没有持仓时返回 `[]`。

`list_stock_positions` 每个持仓：`symbol`、`shares`、`coveredShares`（被 call 覆盖）、`availableShares`（可卖）、`totalCost`、`averageCost`，以及 `lots[]`（FIFO 顺序）：`tradeId`、`type`（`BUY` 买入 / `TRANSFER_IN` 转入 / `ASSIGN_BUY` 被指派得到 / `EXERCISE_BUY` 行权得到）、`tradedAtLocal`、`tradeDate`（只有转入有值）、`originalShares`、`remainingShares`、`originalCost`、`remainingCost`、`note`、`splitAdjustments[]`（该批次经历的拆股 / 合股：`ratioLabel`、`effectiveDate`、`sharesBefore`、`sharesAfter` 等）；持仓另有 `pendingFractionalShares` 和 `pendingFractions[]`（待现金入账的零股，`splitTradeId` 即 `record_fractional_cash` 的 `fractionId`）。`originalShares` 是录入时的股数，有调整信息时以 `remainingShares` 为准；待入账零股不算持股，只有待入账零股的标的也有一行（`shares` 0）。不带行情、市值、未实现盈亏。没有持仓时返回 `[]`。

三个股票写工具、被指派 / 行权 / 作废工具和 `record_cash_income` 不接受自己没有的参数（如给卖出传 `lotTradeIds`），会直接报错、不写入，以免写错的参数被忽略而变成 FIFO 卖出。`refresh_quotes` 和 `get_` 开头的工具、`list_roll_chains` 也一样（如给 `refresh_quotes` 传 `symbol`）。

### 被指派、行权、到期作废（FEAT-058）

**记错类型的后果**：三种记录都不能修改，本 MCP 也不能删除。把被指派记成作废（或反过来），只能到网页的交易列表删除后重记。所以：

- **结果由你或券商确认**：工具不看行情、不判断结果，AI 也不应根据价格或"已到期"推断；只说"到期了"时它应先问。到期当晚券商可能还没出结果，等结果出来再记
- **该用哪个**：空头被对方行权 = 被指派；多头自己行权（含自动行权）= 行权；没有任何股票交割 = 作废；在市场上买回 / 卖出是平仓（`record_option_close`）
- **股票和现金自动生成**：put 被指派、call 行权得到股票；call 被指派、put 行权交出股票。不要再用股票工具录一次
- **日期**：填实际被指派 / 行权的美东日期（到期时发生的填到期日），不是券商入账日期；记在当天 16:00，当天的 16:00 起才能记。作废没有日期参数，固定记在到期日 16:00，到期日 17:30 起才能记
- **张数**：从 `list_option_positions` 的 `assignChoices` / `exerciseChoices` 中选；作废填 `expiryContracts`（总是整个持仓）。同一合约一部分被指派 / 行权、其余作废时，**先记被指派 / 行权，再记作废**
- **作废**可以一次记多个持仓：有一个不能作废就全部不保存，原因逐个列在 `failures`（Q312）
- **期权盈亏**：被指派 / 行权的期权 `realizedPnl` = 被覆盖开仓批次的开仓净额（含手续费）；权利金不计入股票成本或卖出实收，股票成本 = 行权价 × 股数 + 费用，卖出实收 = 行权价 × 股数 − 费用（FEAT-061）
- **超时、断线或 5xx**：可能已经记入，不要直接重试；先用 `list_option_positions` 和 `list_stock_positions` 核对。工具自己也从不重试

### 拆股 / 合股、零股、交割现金（FEAT-060）

**比例方向**：`ratioOld : ratioNew` 是"旧 : 新"，每 `ratioOld` 股变成 `ratioNew` 股。8 并 1 → `ratioOld` 8、`ratioNew` 1；1 拆 2 → 1、2。复述时说成"每 8 股变 1 股"。比例和生效日只能来自用户或券商记录，不按行情或新闻推测；生效日是券商公告的生效日（美东），不是入账日。每个账户分别记。

- **先试算再记录**：先 `preview_stock_split`，请用户把 `sharesAfter` 和零股与券商显示的新股数核对；一致后复述账户、标的、生效日、比例，确认后再 `record_stock_split`
- **期权**：试算的 `options[]` 是拆股时点的未平期权。记录时每个都要在 `adjustedOptions` 给出券商显示的新代码（如 `ZEXA1`），由用户提供，`newSymbolDefault` 只是预填；`newSymbol` 不能是空串，试算想用预填值就整项不传。旧合约被移除（已实现恒为 `0.00`，返回里没有这个字段），开仓时间、开仓净额、冻结原样结转到调整后合约。不要为了录入先平仓或作废旧期权；券商显示的调整后合约价格是占位数字，不要据此设手动 mark
- **零股**：记录拆股时不填零股现金，零股挂为待入账（`list_stock_positions` 的 `pendingFractions[]`）。现金到账后，用户告诉实际到账总额和日期，再用 `record_fractional_cash`（`fractionId` = `pendingFractions[].splitTradeId`）。已入账的零股后端会拒绝"该零股已经入账"
- **交割现金**：`set_adjusted_option_cash` 设置调整后合约每张交割的现金，金额须来自用户或券商 / OCC 公告，不按零股比例估算；只影响估值。不能清空（回到"未定"），需要时在网页操作；同一值再设一次无害
- **不要用别的工具代替**：不要用股票买入 / 卖出 / 转入记股数变化或零股，不要用入金或股息记零股现金
- **记错的后果**：本 MCP 不能修改或删除，只能在网页处理（拆股只能删最近一次）
- `list_option_positions` 的 `symbol` 过滤也匹配交割标的：查 `ZEXA` 会带出 `ZEXA1` 的调整后合约

### 股息和利息（FEAT-070）

`record_cash_income` 一次记一笔已到账的股息或利息：增加现金、计入盈亏，不算净投入。

- **标的**：只有股息可以填，没说时先问一次，不想填可以省略。拆股 / 合股后仍填股票代码（`ZEXA`），不填调整后期权的代码（`ZEXA1`）
- **时间**：填到账日，不是除息日。只知道日期时用当天 09:30（今天还没到 09:30 就用当前时间），并在复述里说明
- **不能用它记**：预扣税、付给券商的利息、入金、出金、费用（到网页资金页记录）；零股现金用 `record_fractional_cash`
- **以前按入金记的**：到网页资金页把类型改成股息或利息，不要再录一次
- **超时、断线或 5xx**：可能已经记入。用同样的参数再调一次（不加 `allowDuplicate`），由防重复检查判断；可以用 `get_cash_ledger` 核对
- 不能修改或删除，记错到网页资金页处理

### 刷新报价与查看盈亏（FEAT-056）

先 `refresh_quotes`，再 `get_unrealized_pnl`。

**`refresh_quotes`** 等同网页的"立即刷新"：
- 刷新全部账户持有的标的；只更新报价（会替换手动价），不改交易、现金、已实现盈亏
- 1 分钟内只能刷新一次，与网页按钮共用。冷却中不是错误：`performed` 为 `false`，`message` 写明上次时间和何时可再刷新；工具不等待、不重试
- 部分或全部标的拉取失败也不是错误：`message` 逐个列出没有完全更新的标的和原因，旧报价保留
- 可能要几十秒，最多等 **120 秒**（其它工具 15 秒）。超过后返回失败，但后端可能仍在刷新：不要马上再刷新，等 1–2 分钟后用 `get_unrealized_pnl` 看报价时间
- **客户端自己的超时**：MCP 客户端也有请求超时（SDK 默认 60 秒），由客户端决定，本 server 改不了。客户端请求进度时，本 server 每 10 秒发一次进度通知，收到进度会重新计时的客户端不会先超时。如果客户端仍先报超时，处理方法同上；Claude Code 可用环境变量 `MCP_TOOL_TIMEOUT`（毫秒）调整

**`get_unrealized_pnl`** 只读，不触发刷新：
- `accountId`、`asOfDate`
- `summary`：`option` / `stock` / `total`（各有 `marketValue`、`unrealizedPnl`、`includedCount`、`noQuoteCount`、`expiredPendingCount`）和 `excludedLabel`
- `options[]`：合约与持仓字段、`marketValue`、`unrealizedPnl`、`unrealizedPnlPercent`、`unrealizedStatus`、`unrealizedLabel`，以及 `optionQuote`（价格是 `mark`）和 `underlyingQuote`（价格是 `price`）
- `stocks[]`：`symbol`、`shares`、`totalCost`、`averageCost`、同样 5 个盈亏字段、`quote`
- `marketData`：`stale`、`warning`、`lastSuccessAtLocal`、`lastAttemptAtLocal`、`lastRefreshAtLocal`、`refreshAvailableAt`（UTC）、`refreshAllowed`

读数字时注意：
- 报价时间是 `quoteTimeLocal`（美东）；`manual` 为 `true` 是手动价，`staleLabel` 有值表示行情未更新
- 期权空头市值为负；未实现盈亏不含将来的平仓手续费
- `null` 表示无法计算（`NO_QUOTE` 无报价、`EXPIRED_PENDING` 已到期待处理），不是 0；合计不含这些持仓，见 `excludedLabel`
- 四个后端请求中任一失败，整个工具返回失败。刷新进行中读取时，合计与各行可能取自前后两个时刻，刷新结束后再读即一致

### 按月 / 季 / 年查看盈亏（FEAT-057）

**`get_period_pnl`** 只读，不触发刷新。返回 `asOfDate`（后端的美东今天）和 `accounts[]`（顺序同 `list_accounts`，含没有记录的账户），每项：
- `accountId`、`accountName`
- `month`（当月 1 日起）、`quarter`（自然季度首日起）、`year`（1 月 1 日起），都到 `asOfDate` 为止，两端包含：`startDate`、`endDate`、`closedCount`、`realizedPnlTotal`、`option` 和 `stock`（各有 `closedCount`、`realizedPnl`），以及该周期的 `dividends`（股息）和 `interest`（利息），没有时为 `"0.00"`。与网页盈亏分析页的"已实现"选同一账户、同一日期范围时相同
- `unrealized`：当前未实现盈亏快照，内容同 `get_unrealized_pnl` 的 `summary`，另有自己的 `asOfDate`

读数字时注意：
- 周期数字**只是已实现盈亏**，不含仍持有的持仓；`unrealized` 是现在的快照，不是周期内的变化，两者不要相加
- 已实现盈亏不含股息、利息，它们单独列出（`dividends`、`interest`），不要加进已实现
- 不含账户费用（FEAT-067，券商收取的、不属于某笔交易的费用），费用用 `get_pnl_by_symbol` 看
- 三个周期互相包含，不能相加；没有跨账户合计，需要时由调用方自己加
- 被指派 / 行权的期权记 1 笔，盈亏 = 被覆盖开仓批次的开仓净额（含手续费），计入 `option`；权利金不计入股票成本或卖出实收（FEAT-061）
- `closedCount` 是记录数：一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1）
- 已到期待处理的持仓（见 `excludedLabel`）还没有计入已实现盈亏，记录被指派 / 行权 / 作废后才计入
- 任一后端请求失败，整个工具返回失败，不返回一部分账户或周期。读取途中有人录入交易时，各周期可能取自前后两个时刻，再读一次即一致

### 到期提醒、展期链、账户表现（FEAT-071）

三个都只读，不触发报价刷新。字段见 `docs/api/FEAT-071.md`。返回 `accounts[]`（顺序同 `list_accounts`，含没有数据的账户），没有跨账户合计；`null` 表示不适用或算不出，不是 0。任一后端请求失败，整个工具返回失败。

**分页**：`page` 默认 1，`size` 默认 20、最多 100，对每个账户分别计算。`totalItems` 是总条数，`remaining` 是后面还有几条；大于 0 时另有 `message`。

**`get_expiration_alerts`** 内容与首页卡片相同：
- `attention[]` 需关注，`upcoming[]` 7 天内到期，`unjudgedLabel` 是没有判断价内 / 价外的较远空头
- 价内不等于已被指派，不能据此记录结果；没有除息日数据
- 查持仓或盈亏的三个工具（`list_option_positions`、`get_unrealized_pnl`、`get_period_pnl`）的说明会让 AI 顺便查一次提醒，每次对话最多一次（Q372）。这靠说明引导，不能保证每次都做到

**`list_roll_chains`** 与策略页的"展期链"相同：
- `inProgressCount`、`endedCount` 按 `symbol` 过滤，不受 `status` 影响
- `cumulativeNet`（累计净收）含还没平仓的权利金，不等于已赚到的钱
- 明细行的 `rollNetAmount` 是整次展期的净额，同一次的几行相同，不能相加
- `suggestions[]` 是可能的展期，不受参数影响；要在网页确认或忽略

**`get_account_performance`** 按每日收盘价，不是现在的价格：
- 默认只有汇总；`includeDaily: true` 另带每日数据 `days[]`，最近的在前。没有它却传 `page` / `size` 会报错
- `breakdown` 的 `total.pnl` 等于 `rangePnl`，已包含股息、利息、费用、待入账零股和未归类差额，不要再加一次
- 区间盈亏 `rangePnl` 至少要有两个有总值的日子；各账户的不要相加当作网页"全部账户"的数字

### 交易、平仓、资金流水、按标的的盈亏（FEAT-072）

四个都只读，账户、分页、失败的规则同上一节。字段见 `docs/api/FEAT-072.md`。

**`list_trades`**：期权和股票分开查。股票行的 `action` 就是后端的 `type`。被指派 / 行权的现金记在期权记录上，生成的股票记录 `cashChange` 为 `"0.00"`。`SPLIT_OPEN` 的 `netAmount` 是原开仓结转来的同一笔权利金，不是新收付。

**`list_closed_trades`**：`closedCount`、`realizedPnlTotal` 是全部符合条件的，不只是这一页。一次 call 被指派或 put 行权算 2 笔。

**`get_cash_ledger`**：
- 三个现金数总是现在的，不随日期变化
- 默认不列交易收付，`tradeRowCount` 是同一日期范围内没有列出的条数
- 后端的流水没有筛选，所以按时间倒序每次读 100 条再过滤；给了 `startDate` 会提前停
- 读取途中有人改了流水时返回 `读取资金流水时数据有变动，请再调用一次`

**`get_pnl_by_symbol`**：已实现盈亏不含股息、利息、账户费用。`symbol` 为 `null` 的一行是没有填标的的股息。

### 录入股票容易弄错的三处

这些内容也写在工具说明里，供调用的 AI 遵守。

1. **买入还是转入**：买入 = 用本账户现金买的，会扣现金。转入 = 开始使用 Option Manager 之前就持有的股票，不动现金。
2. **被指派 / 行权的股票不要录**：put 被指派、call 行权得到的股票，以及 call 被指派、put 行权交出的股票，由 Option Manager 的被指派 / 行权记录自动生成，再录一次会重复计算。请用 `record_option_assignment` / `record_option_exercise` 记录那笔期权（股票工具不会拦截这种重复，Q305）。录入前先用 `list_stock_positions` 看股票是否已在持仓里。例外：期权本身发生在使用本系统之前、系统里没有它的记录，这样得到且仍持有的股票用转入。
3. **金额是总额，不是每股价格**：买入 = 实付总额（含手续费），卖出 = 实收总额（已扣手续费），转入 = 总成本（含手续费），都填正数。例：买 200 股、每股 7.50、手续费 0.65 → `"1500.65"`，不是 `"7.50"`。

### 失败时返回（`isError: true`）

| 情况 | 内容 |
|---|---|
| 后端 4xx / 5xx | JSON：`{"httpStatus": 422, "code": "...", "message": "中文原因", "status": 422, "path": "...", "timestamp": "...", "details": [...]}`（后端错误体原样，加 `httpStatus`）；5xx 另加 `hint`：`后端返回了意外的响应（HTTP 500），请查看后端日志` |
| 疑似重复（Q289、Q304） | JSON：`{"code": "DUPLICATE_SUSPECTED", "message": "疑似重复录入：本账户已有相同的记录（交易 id 2：…），本次没有录入。…allowDuplicate: true…", "existingTradeIds": [2], "existingTrades": [...]}` |
| 被指派 / 行权 / 作废的写入请求超时、断线、5xx 或响应不是 JSON | 同本表对应的情况，另写明 `可能已经记入，不要直接重试；先用 list_option_positions 和 list_stock_positions 核对`（5xx 在 `hint` 中） |
| 拆股、零股入账、交割现金的写入请求超时、断线、5xx 或响应不是 JSON | 同上，提示分别为 `可能已经记入，不要直接重试；先用 list_stock_positions 核对（有期权时也用 list_option_positions）`、`可能已经记入，不要直接重试；先用 list_stock_positions 核对该零股是否还在待入账`、`可能已经保存，不要直接重试；先用 list_option_positions 核对该合约的 deliverableCashPerContract` |
| `record_cash_income` 的写入请求超时、断线、5xx 或响应不是 JSON | 同上，提示为 `可能已经记入；用同样的参数再调一次（不加 allowDuplicate），由防重复检查判断` |
| 后端连不上 | 文本：`Option Manager 后端没有运行（<地址> 连不上），请先运行 start.cmd` |
| `refresh_quotes` 超过 120 秒 | 文本：`刷新超过 120 秒还没有完成（<地址>）。后端可能仍在刷新，请不要马上再次刷新；等 1–2 分钟后用 get_unrealized_pnl 查看报价时间` |
| 后端超时（其它工具，15 秒） | 文本：`Option Manager 后端没有响应（<地址> 超时），请确认后端正在运行（start.cmd）后重试` |
| 响应不是 JSON | 文本：`后端返回了意外的响应（HTTP 502，不是 JSON…）。请确认 <地址> 上运行的是 Option Manager 后端` |
| 响应缺少约定的字段 | 文本：`后端返回了意外的响应（结构不符合约定）。请确认 <地址> 上运行的是 Option Manager 后端` |
| 地址配置无效 | 文本：`OPTIONMGR_API_URL 配置无效（<值>）：只允许 localhost 或 127.0.0.1。…` |
| 参数类型不对（schema） | MCP 输入校验错误，如 `金额请用字符串（如 "120.35"），不要用数字 at netAmount` |

### 防重复（Q289、Q304、Q313、Q326、FEAT-070）

期权录入前用 `GET /api/option-trades` 查同账户、同合约、同方向、同张数、同净额（按数值比较）、成交时间在同一分钟（美东）的已有记录；有就拒绝并给出已有交易 id，不写入。确认是另一笔相同的交易时，传 `allowDuplicate: true` 跳过检查。
- 指定批次平仓没带 `contracts` 时不比较张数
- 查询本身被后端拒绝（如参数格式不对）时跳过检查，直接调用写接口，让后端返回它自己的错误

股票录入前用 `GET /api/stock-trades` 查同账户、同标的、同类型、同股数、同金额（按数值比较）的已有记录，其余做法相同：
- 买入、卖出还要求成交时间在同一分钟（美东，不看秒）；转入不看日期（期初持仓的日期常是估计的）
- 卖出不比较所选批次；没带 `shares` 时用各批股数之和比较
- 查询被后端拒绝（4xx）时跳过检查，由写接口返回错误；连不上、5xx 或响应不符合约定时不写入
- 只和同类型比较，不会发现"被指派已生成、又手工录了一次"

被指派 / 行权录入前用 `GET /api/option-trades` 查同账户、同合约、同类型（`ASG` / `EXR`）、同张数的已有记录，**不看日期、费用和股票批次**；没有查完（连不上、超时、5xx、响应不符合约定）时不写入，被 4xx 拒绝时由写接口返回错误。作废不查重：总是整个持仓，第二次会因没有持仓被后端拒绝。

拆股录入前用 `GET /api/stock-trades?type=SPLIT` 查同账户、同标的、同比例的已有拆股 / 合股记录，**不看生效日**（Q326）；有就返回 `DUPLICATE_SUSPECTED`，`existingTrades[]` 只列 id、标的、生效日、比例。没有查完时不写入，被 4xx 拒绝时由写接口返回错误。零股入账和交割现金不查重。

股息、利息录入前用 `GET /api/cash/ledger` 查同账户、同类型、同金额（按数值比较）、同一美东日期的已有记录：
- 两边都填了标的且不同时不算重复；任一边没填就算
- 同一天、同金额的**入金**也算，可能以前按入金记录过
- `existingTradeIds` 是资金记录 id，与录入时返回的 `id` 相同；`existingTrades[]` 只列 id、类型、标的、金额、时间、备注
- 没有查完时不写入；被 4xx 拒绝，或金额、时间格式不对、利息带了标的时，由写接口返回错误
- 查重和写入不是一个整体：两次调用同时进行时可能都查不到对方，所以要逐笔调用

## 不提供

修改 / 删除（含拆股、零股入账、股息、利息）、清空调整后合约的交割现金、入金、出金、费用（Q291）；选择哪一笔期权批次被指派 / 行权（Q260，总是最早的整笔批次）；根据行情判断到期结果；设置 / 清除手动价、只刷新某个标的或账户、Greeks；确认或忽略展期提示、手动关联展期；跨账户合计；dryRun（Q290）。这些请在 Option Manager 网页上做。
