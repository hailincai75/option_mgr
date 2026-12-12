# FEAT-060: MCP 记录拆股 / 合股和零股入账

- **Status:** Verified
- **Priority:** P0（随 FEAT-028）
- **Depends on:** FEAT-028（拆股 / 合股，后端与网页）、FEAT-062（拆股时的期权处理）、FEAT-053 / 055 / 058（MCP server、股票工具、事件工具的写法）
- **Scope:**
  - [x] Backend: Done — MCP server（backend-dev 实现，只改 `mcp/` 和文档；用 FEAT-028 的试算、保存、零股入账接口，**预计不另改 `backend/`**）
  - Frontend: N/A

## 背景 / 用户故事
用户原话："……我需要系统支持这个操作，并在mcp export这个功能"；零股现金"可以是我拿到现金之后通知你修改现金，或者你增加一个功能说明在等现金入账，后面可以平掉"。

作为期权交易者，我想在投资分析的 Claude 对话里记录拆股 / 合股，并在零股现金到账后告诉 Claude 把零股平掉，以便不必切到网页。

最大的风险是**比例写反或重复记录**（8 : 1 记成 1 : 8，或同一次合股记两次，股数被除两次）：MCP 不能修改、删除，所以工具说明（规则 5）和查重（规则 3）与录入本身同样重要。

## 已定的口径（沿用）
- MCP：Q285–Q288、Q290–Q295（薄包装、`accountId` 必填、不提供修改 / 删除、只连本机）；每种写操作一个工具（同 Q302）；写入超时 / 5xx 的提示同 FEAT-058 规则 7
- 拆股、零股的规则、计算和拒绝原因全部见 FEAT-028，MCP 不重复计算、不重复校验

## 规则
（按 Q325–Q327 的推荐写。）

1. **薄包装**：同 FEAT-058 规则 1：只调现有 REST；金额用字符串；后端错误原样返回；连不上返回 Q286 的提示；拒绝未知参数。
2. **新增 4 个工具**（名称为建议），共 18 个：
   - `preview_stock_split`（只读，Q325）：调 FEAT-028 的试算，原样返回（调整前 / 后股数、零股、零股成本、每批调整前后，以及 FEAT-062 的受影响期权和调整后合约）。
   - `record_stock_split`：调 FEAT-028 的保存，返回后端记录的完整 JSON（含待入账零股的标识、期权移除和调整开仓）。有受影响期权时必须带 `adjustedOptions`，每个受影响期权一项：`expirationDate`、`strike`、`optionType`、`newSymbol`（试算也可带，用于预览）。
   - `record_fractional_cash`：对一条待入账零股记零股入账（FEAT-028 规则 6），返回"零股现金"记录（实收、成本、已实现盈亏、现金变化）。
   - `set_adjusted_option_cash`：设置或修改调整后合约的每张交割现金（FEAT-062 规则 4），返回合约的交割属性。不查重（同一值再设一次无害）。
3. **防重复**（Q326）：
   - 拆股：写入前查同账户、同标的、同比例的已有拆股 / 合股记录，**不看生效日**。已存在 → 返回 `DUPLICATE_SUSPECTED`（格式同 FEAT-053，带已有记录 id 和生效日），不写入；`allowDuplicate: true` 跳过。查重没有完成（超时、5xx、响应不符合约定）→ 不写入；查重被后端以 4xx 拒绝 → 跳过，由写接口报错。
   - 零股入账不查重，也没有 `allowDuplicate`：已入账的零股后端会拒绝（"该零股已经入账"）。
4. **写入超时或 5xx**：返回失败，写明"可能已经记入，不要直接重试；先用 `list_stock_positions` 核对"。不自动重试。
5. **工具说明**（各工具写全适用的内容，不依赖 AI 读过别的工具）：
   - a. **比例、生效日必须来自用户或券商记录**，不得根据行情、新闻或股价变化推测；缺了先问。
   - b. **比例方向**："旧 : 新"，每 `ratioOld` 股变成 `ratioNew` 股：8 并 1 → 8、1；1 拆 2 → 1、2。复述时说成"每 8 股变 1 股"。
   - c. **先试算再记录**：先调 `preview_stock_split`，把调整后股数和零股告诉用户，请用户与券商显示的新股数核对；一致后复述账户、标的、生效日、比例，确认后再调 `record_stock_split`。
   - d. **零股现金不在拆股时填**：记录后零股挂为"待现金入账"；现金到账、用户告诉金额后再用 `record_fractional_cash`。
   - e. **零股入账**：金额和到账日期必须是用户说的券商实际入账数（总额，不是每股价格），不得估算；先用 `list_stock_positions` 找到待入账零股并复述（标的、零股股数、金额、日期），确认后调用。
   - f. **不要用别的工具代替**：不要用股票买入 / 卖出 / 转入记股数变化或零股，不要用入金记零股现金，否则重复计算。
   - g. **每个账户分别记**；生效日是券商公告的生效日（美东），不是入账日。
   - h. **期权**：试算列出的每个未平期权会移除旧合约，开仓时间、开仓净额（含手续费）、冻结原样结转到调整后合约（不计已实现）。期权的处理必须按券商实际：新代码（如 ZEXA1）由用户按券商显示提供并确认，不得自行编造；复述时逐个列出旧合约 → 新代码。不要为了录入而先平仓或作废旧期权。券商显示的调整后合约价格 / 市值是占位数字，不要据此设手动 mark。
   - j. **交割现金**（`set_adjusted_option_cash`）：每张交割现金须来自用户或券商 / OCC 公告，不得按零股比例估算；复述合约和金额，确认后调用。
   - i. **记错的后果**：本 MCP 不能修改或删除，只能到网页处理（拆股只能删最近一次）。
6. **`list_stock_positions`**（Q327）：每个持仓增加后端返回的待入账零股（标识、生效日、股数、成本、来源批次），每个批次增加调整信息（比例、生效日、调整前 → 调整后股数），原样带出；已有字段和参数不变。说明加一句：`originalShares` 是录入时的股数，有调整信息时以 `remainingShares` 为准；待入账零股不算持股。
7. **`list_option_positions`**：每个持仓原样带出后端的交割标的、每张交割股数、每张交割现金、估值来源和"交割现金未定"标记（FEAT-062）；已有字段不变。

## 需要的数据和操作（给实现方）
**输入**（✓ 必填，○ 可选，— 没有）：

| 参数 | 试算 | 拆股 | 零股入账 | 交割现金 |
|------|------|------|------|------|
| `accountId`（整数） | ✓ | ✓ | ✓ | ✓ |
| `symbol`、`effectiveDate`（`YYYY-MM-DD`）、`ratioOld`、`ratioNew`（整数） | ✓ | ✓ | — | — |
| `fractionId`（取自 `list_stock_positions`） | — | — | ✓ | — |
| `amount`（字符串，如 `"46.00"`）、`cashDate`（`YYYY-MM-DD`） | — | — | ✓ | — |
| `adjustedOptions`（`[{expirationDate, strike, optionType, newSymbol}]`，`strike` 为字符串） | ○ | 有受影响期权时 ✓ | — | — |
| 合约：`symbol`（如 `ZEXA1`）、`expirationDate`、`strike`、`optionType`；`cashPerContract`（字符串） | — | — | — | ✓ |
| `note` | — | ○ | ○ | — |
| `allowDuplicate` | — | ○ | — | — |

**文档**：更新 `mcp/README.md`（新工具、比例方向、零股入账、记错的后果、更新后需重新构建并重启会话）和 `docs/architecture.md` 的 MCP 一节。

## 用户看到什么
- "ZEXA 今天 8 并 1 生效了" → Claude 问账户，先试算："124 股 → 15 股，零股 0.5 股待现金入账，和券商一致吗？"确认后记入
- 几天后"ZEXA 零股的钱到了，46 块，12-10 到账" → Claude 查到待入账零股，复述后入账，报告零股盈亏和现金变化
- "ZEXA 拆股了" → Claude 先问比例和生效日，不猜

## 验收标准
**场景：** 同 FEAT-028 场景 S（账户 2，ZEXA 124 股、总成本 1,172.00，现金 4,848.00，时钟 2026-12-08 10:00）。调用均通过 MCP 客户端，未注明时 `accountId` 2、`symbol` `ZEXA`、`effectiveDate` `2026-12-07`、`ratioOld` 8、`ratioNew` 1。

1. **试算**
   **When** 调 `preview_stock_split` **Then** 返回 124 → 15 股、零股 `0.5000`、零股成本 `"39.13"`、T1 90 → 11、T2 34 → 4，与网页试算一致；不产生记录。

2. **记录合股**
   **When** 调 `record_stock_split` **Then** 成功；`list_stock_positions` 中 ZEXA 15 股、`totalCost` `"1132.87"`，T1、T2 带调整信息（8 : 1，2026-12-07，90 → 11 / 34 → 4），待入账零股 0.5000 股、成本 `"39.13"`；现金仍 4,848.00；网页上的记录与网页录入的相同。

3. **零股入账**
   **Given** 已记 8 : 1，时钟 2026-12-11 **When** 调 `record_fractional_cash`，`amount` `"46.00"`、`cashDate` `2026-12-10` **Then** 返回已实现 `"6.87"`、现金变化 `"46.00"`；待入账零股消失，现金 4,894.00。
   **When** 用相同参数再调一次 **Then** 返回后端拒绝"该零股已经入账"，没有新记录。

4. **带期权的合股**（FEAT-062 场景 P）
   **When** 试算 **Then** 返回受影响期权 ZEXA 2027-01-15 5C 空头 1 张。**When** 记录，`adjustedOptions` [`2027-01-15`、`"5"`、`CALL`、`ZEXA1`] **Then** 返回移除已实现 `"0.00"`、结转开仓净额 `"13.80"`；`list_option_positions` 有 ZEXA1 5C 空头 1 张（`averageNetPerContract` `"13.80"`、每张交割 12 股、交割现金为空、标"交割现金未定"）、没有 ZEXA 5C；`list_stock_positions` 中 ZEXA 12 股、被覆盖 12。
   **When** 调 `set_adjusted_option_cash`，ZEXA1 2027-01-15 5C、`cashPerContract` `"22.50"` **Then** 成功，`list_option_positions` 中交割现金 `"22.50"`，不再标"交割现金未定"。

5. **后端拒绝原样返回**（都不产生记录）
   **When** 调用下列各项 **Then** 返回失败，带 HTTP 状态、`code` 和 FEAT-028 的中文原因：生效日 `2026-12-09`；有未平 ZEXA 期权时不带 `adjustedOptions`；`newSymbol` 为 `ZEXA`；零股入账 `cashDate` `2026-12-06`。

6. **拆股防重复（规则 3）**
   **Given** 已记 8 : 1（生效日 12-07）**When** 再记 8 : 1，生效日 `2026-12-08` **Then** 返回 `DUPLICATE_SUSPECTED`，带已有记录 id 和生效日，不写入，ZEXA 仍 15 股。
   **When** 加 `allowDuplicate: true` **Then** 写入成功，ZEXA 15 → 1 股、零股 `0.8750` 待入账。
   **When**（另起）已记 8 : 1 后记 1 : 2 **Then** 不报重复。

7. **超时与没有运行**（单元测试，模拟 HTTP）
   **Given** 写入请求超过 15 秒没有返回，或返回 500 **Then** 三个写工具都返回失败，含规则 4 的提示，只发过一次写入请求。
   **Given** 拆股查重请求超时或返回 500 **Then** 返回失败，没有发出写入请求。
   **Given** 后端没有运行 **Then** 四个新工具都返回 Q286 的中文提示，不含异常堆栈。

8. **参数**
   **When** `amount` 传数字 `46`、`ratioOld` 传字符串 `"8"`、传未知参数 `ratio: "8:1"`、拆股带 `amount`、零股入账带 `allowDuplicate`、`cashPerContract` 传数字 `22.5` **Then** 参数被拒，不发请求。

9. **工具列表与说明**
   **When** 客户端列出工具 **Then** 共 18 个，原有 14 个参数不变；四个新工具的说明各含规则 5 中适用于它的每一点，且各短于 2048 个字符；`list_stock_positions` 说明含规则 6 的一句。

10. **（人工，用户验收）**
    **Given** 已重新构建 MCP 并重启投资分析会话，用测试账户 **When** 说"ZEXA 合股了，处理一下" **Then** Claude 先问比例和生效日，不调用写工具；回答后先试算并请用户核对；有期权时问券商显示的新代码，不自行编造；确认后记入，没有另录股票卖出或入金。**When** 说"ZEXA 零股的钱到了" **Then** Claude 问金额和到账日期，复述后入账。

## 边界情况
- **拆股时点之后已录了股票交易**：后端可能拒绝并指出那一笔，原样返回；不要为了通过而删除或改交易，先与用户核对。
- **同一账户同一标的有两条待入账零股**（两次合股都没入账）：按生效日复述，由用户指定。
- **到账金额为 0.00**：后端允许；只有用户明确说了才传。
- **同一标的在两个账户**：分别调用。

## Out of Scope
- 后端、前端改动（全部在 FEAT-028）
- 修改 / 删除拆股记录或零股入账（Q291，在网页做）
- 调整后合约的被指派 / 行权、小数股（同 FEAT-028 / 062）
- 根据行情或公告自动发现拆股

## Open Questions
无。Q325–Q327 已定（按建议，用户 2026-12-08），见 `docs/decisions.md`。

## Implementation Notes

### Backend（MCP）
- **契约**：`docs/api/FEAT-060.md`（工具定义）。5 个暂定做法已经主会话确认（2026-12-08）：
  1. `list_option_positions` 的 `symbol` 过滤也匹配 `deliverableSymbol`；
  2. 移除旧合约的已实现盈亏恒为 0.00，只写在工具说明里，不另造字段；
  3. 交割现金不能清空；
  4. 零股参数名用 `fractionId`（= `pendingFractions[].splitTradeId`）；
  5. 查重结果 `existingTrades[]` 只列摘要。
- **改动文件**（`backend/` 未改）：
  - 新增 `mcp/src/splits.ts`：4 个工具的处理逻辑。
  - `mcp/src/server.ts`：注册 4 个工具，工具总数 18；说明中写入规则 5 的 a–j；两个持仓列表工具的说明补充新字段。
  - `mcp/src/optionEvents.ts`：`writeOnce` 改为导出，可指定提示文字和 PUT 方法。
  - `mcp/src/backend.ts`：请求方法加 `PUT`。
  - `mcp/src/tools.ts`：期权持仓带出 `averageNetPerContract`、调整后合约字段和批次 `carriedFrom`；`symbol` 过滤也匹配交割标的；`duplicateFailure` 的用词可替换。
  - `mcp/src/stocks.ts`：股票持仓带出 `pendingFractionalShares`、`pendingFractions[]`，批次带出 `splitAdjustments[]`。
  - 测试：新增 `mcp/test/splits.test.ts`（验收 1–9 中可单元测试的部分，用模拟 HTTP）；`mcp/test/tools.test.ts` 的工具列表改为 18 个。
  - 文档：`mcp/README.md`、`docs/architecture.md`。
- **设计**：
  - 拆股查重：用 `GET /api/stock-trades?symbol=&type=SPLIT` 翻完所有页，比较 `split.ratioOld` / `split.ratioNew`，不看生效日。查询没完成就不写入；查询被后端以 4xx 拒绝时跳过查重。
  - 三个写工具都只发一次写请求；结果不明时各自提示"可能已经记入 / 保存，不要直接重试，先用对应的列表工具核对"。
  - `adjustedOptions` 映射为后端的 `optionAdjustments`；`symbol` 和 `newSymbol` 去掉首尾空白并转大写。
  - 4 个工具的说明长度：preview 1188、record_stock_split 1374、record_fractional_cash 719、set_adjusted_option_cash 608 个字符，都短于 2048。
- **测试**：`npm run typecheck`、`npm test`（7 个文件 321 个测试）、`npm run build` 全部通过。
- **已知限制**：
  - 验收 10 需要人工验收：重新构建 MCP 并重启投资分析会话后，用测试账户进行。
  - 期权持仓的 `valuationSource` 等字段只是原样带出，在没有调整后合约时为 `null` 或普通值。
