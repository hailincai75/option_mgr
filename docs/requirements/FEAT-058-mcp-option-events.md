# FEAT-058: MCP 记录被指派、行权、到期作废

- **Status:** Verified（2026-12-04；验收 10 待用户人工确认）
- **Priority:** P1（下一个到期日 2026-12-18 之前要能用）
- **Depends on:** FEAT-053 / 055（MCP server、股票工具）、FEAT-012 / 015（作废、批量作废）、FEAT-013 / 041（被指派）、FEAT-014（行权）、FEAT-054（股票批次）
- **Scope:**
  - [x] Backend: Done — MCP server（backend-dev 实现，只改 `mcp/` 和文档；**预计不改 `backend/`**，见"现有接口核对"）
  - Frontend: N/A

## 背景 / 用户故事
用户原话："'指派、行权、到期作废'马上就会用到了，加到mcp去"。Q303 当时定为"不做，需要时另立需求"，这就是那个需求。

作为期权交易者，我想在投资分析的 Claude 对话里直接记录到期和指派的结果，以便不必切到网页。

最大的风险是**记错类型**（把被指派的期权记成作废，或反过来）：三种记录都不能修改，MCP 里也不能删除。所以工具说明（规则 8）和返回结果（规则 9）与录入本身同样重要。

## 已定的口径（沿用）
- MCP：Q285–Q288、Q290–Q295（`accountId` 必填、不做预览、不提供修改 / 删除、只连本机）；每种写操作一个工具（同 Q302 的做法）
- 被指派、行权：只填美东日期，记在该日 16:00（Q76 / Q81）；日期为今天时 16:00 起才能记（Q94）；必须是最早的整笔开仓批次，不能选期权批次（Q73 / Q112 / Q260）；权利金并入股票，期权已实现 0.00（Q8 / Q111）
- 作废：到期日美东 **17:30** 起才能记（Q10），记在到期日 16:00（Q63）；整个持仓一次作废（Q65）；批量时全部成功或全部不保存（Q116）
- 交出股票时可指定股票批次，默认 FIFO（Q296 / Q297）；三种记录都不能修改，只能删除后重记（Q66 / Q299）

## 规则
（按 Q312–Q314 已定方案。）

1. **薄包装**：同 FEAT-053 规则 1、3、4、5：只调现有 REST，不做业务计算或业务校验；金额用字符串；后端错误原样返回（含批量作废的 `failures`）；连不上时返回 Q286 的提示。新工具拒绝未知参数（同 FEAT-055）。
2. **新增 3 个写工具**（名称为建议），共 14 个：
   - `record_option_assignment`：空头 put / call 被指派
   - `record_option_exercise`：多头 call / put 行权
   - `record_option_expiration`：一个或多个持仓到期作废（Q312）
3. **`list_option_positions` 增加返回字段**（已有字段和参数不变），原样取自后端：`expiryPending`、`expirable`、`expiryContracts`、`assignable`、`assignChoices`、`assignmentDateMax`、`exercisable`、`exerciseChoices`、`exerciseDateMax`。没有这些字段，AI 不知道能记哪些张数和日期。
4. **股票批次**：只有 call 被指派、put 行权可带 `selectedLots`；不带 = FIFO。`tradeId` 取自 `list_stock_positions`。含义、校验和错误同 FEAT-054。
5. **防重复：被指派、行权**（Q313）：写入前查同账户、同合约、同类型、同张数的已有记录，**不看日期、费用和股票批次**。
   - 已存在 → 返回 `DUPLICATE_SUSPECTED`（格式同 FEAT-053，带已有记录 id 和日期），不写入；`allowDuplicate: true` 跳过检查。
   - 查重没有完成（超时、5xx、响应不符合约定）→ 不写入；查重被后端以 4xx 拒绝 → 跳过，由写接口报错（同 FEAT-055）。
6. **防重复：作废**不查重，也没有 `allowDuplicate`：作废总是整个持仓，第二次会因没有持仓被后端拒绝。
7. **写入请求超时或返回 5xx**：返回失败，写明"可能已经记入，不要直接重试；先用 `list_option_positions` 和 `list_stock_positions` 核对"。不自动重试。
8. **工具说明（给调用方 AI 看的 description）**。三个新工具各自写全适用的内容，不依赖 AI 读过别的工具：
   - a. **结果由用户或券商确认**：只有用户明确说了（或给出券商记录）是被指派、行权还是作废，才能调用。**不得根据行情、行权价或"已到期"自行推断**；只说"到期了"时先问。标的价只能用来提醒：看起来是实值却要记作废时，先请用户再核对券商。
   - b. **等券商结果**：到期当晚券商可能还没出结果。空头实值期权到期通常会被指派，多头实值期权到期通常会被自动行权，都不是作废。
   - c. **记错的后果**：三种记录不能修改，本 MCP 不能删除，记错只能到网页交易列表删除后重记。
   - d. **该用哪个**：空头被对方行权 = 被指派；多头自己行权（含自动行权）= 行权；没有任何股票交割 = 作废。在市场上买回 / 卖出是平仓，用 `record_option_close`。
   - e. **股票和现金自动生成**：put 被指派、call 行权得到股票；call 被指派、put 行权交出股票。**不要再用 `record_stock_buy` / `record_stock_sell` / `record_stock_transfer_in` 录一次。**
   - f. **日期**：填实际被指派 / 行权的美东日期，不是券商入账或交收的日期；到期时发生的填到期日（周五到期、周末或周一才看到，仍填周五）。
   - g. **张数**：先调 `list_option_positions`，从 `assignChoices` / `exerciseChoices` 中选；作废填 `expiryContracts`。**同一合约一部分被指派 / 行权、其余作废时，先记被指派 / 行权，再记作废**；反过来作废会清掉全部。
   - h. **费用**：券商收了指派费 / 行权费才填；没有就省略（按 0.00）。不知道时先问。
   - i. **股票批次**：会交出股票、且该标的有多个批次时，先用 `list_stock_positions` 列给用户，问用哪个批次；用户说默认就不传。
   - j. **复述**：调用前复述账户、类型、合约、张数、日期、费用，以及将买入 / 交出的股数和批次；多个作废逐个列出。用户确认后再调用。
   - k. **结果怎么读**：见规则 9。
   - **改已有工具的说明**：三个股票写工具中"请到网页记录被指派 / 行权（本 MCP 没有这个工具）"改为使用新工具，"例外"一句保留；`record_option_close` 加一句"被指派、行权、作废不要用平仓记录，用对应的工具"。
9. **返回后端记录的完整 JSON**，说明要 AI 向用户报告：
   - 被指派、行权：`realizedPnl` `"0.00"` 是因为权利金已并入股票，不代表没赚到。
     - 得到股票：股数 `shares`、成本 `stockCost`、每股成本 `stockCostPerShare`
     - 交出股票：实收 `proceeds`、成本 `soldCost`、股票已实现 `stockRealizedPnl`、所用批次 `soldLots` 和 `lotMode`
   - 作废：每个持仓的 `realizedPnl`，以及合计 `realizedPnlTotal`、`frozenChangeTotal`
   - 都有：现金变化 `cashChange`、冻结变化 `frozenChange`（负数 = 释放）

## 需要的数据和操作（给实现方）

**输入**（✓ 必填，○ 可选，— 没有这个参数）：

| 参数 | 被指派 | 行权 | 作废 |
|------|------|------|------|
| `accountId`（整数） | ✓ | ✓ | ✓ |
| 合约：`symbol`、`expirationDate`、`strike`（字符串）、`optionType` | ✓ | ✓ | 在 `positions[]` 每项中 ✓ |
| `contracts`（整数） | ✓ | ✓ | 在 `positions[]` 每项中 ✓ |
| `assignmentDate` / `exerciseDate`（`YYYY-MM-DD`） | ✓ | ✓ | — |
| `assignmentFee` / `exerciseFee`（字符串） | ○ | ○ | — |
| `selectedLots`（`[{tradeId, shares}]`） | ○ 仅 call | ○ 仅 put | — |
| `note`、`allowDuplicate` | ○ | ○ | — |
| `positions`（数组，至少 1 项） | — | — | ✓ |

**现有接口核对**（PM 对照 FEAT-012 / 013 / 014 / 015 / 041 / 054 契约和控制器，没有发现需要改后端的地方）：
- 录入：三种操作都有现成接口。作废一律走批量接口，只有一个持仓时也是，错误格式因此一致。
- 查重：期权交易列表可按合约和类型（`ASG` / `EXR`）筛选并分页，返回张数、日期和 id。
- 规则 3 的字段在期权持仓接口里都有，MCP 目前没有带出。

**文档**：更新 `mcp/README.md`（新工具、记错类型的后果、改掉"到网页记录"的文字、更新后需重新构建并重启会话）和 `docs/architecture.md` 的 MCP 一节。

## 用户看到什么
- "券商显示 QRTV 50 put 3 张都被指派了" → Claude 查持仓、复述"买入 300 股，日期 12-18，费用？"，确认后记入，回复股票成本和现金变化
- "IXQZ 25 call 被指派" → 该标的有两个批次，Claude 先问交出哪一批
- "12-18 到期的都作废了" → Claude 逐个列出持仓请用户确认，再一次记入
- "QRTV 12-18 到期了，处理一下" → Claude 先问结果是什么，不直接记录

## 验收标准
**场景 S：** 时钟美东 2026-12-21（星期一）10:00，标的均为虚构。账户 2"小账户"，期权都是 2026-12-18 到期：

| | 时间 | 记录 |
|---|---|---|
| D | 11-02 10:00 | 入金 30,000.00 |
| T1 / T2 | 11-03 10:00 / 11-04 10:00 | 买入 IXQZ 100 股 2,800.00 / 100 股 2,200.00 |
| P1 / P2 | 11-10 10:00 / 11-11 10:00 | STO QRTV 50P 2 张 240.00 / 1 张 130.00 |
| C1 | 11-12 10:00 | STO IXQZ 25C 1 张 60.00 |
| P3 | 11-13 10:00 | STO QRTV 40P 1 张 45.00 |
| L1 | 11-16 10:00 | BTO QRTV 60C 1 张 75.00 |
| L2 | 11-17 10:00 | BTO IXQZ 26P 1 张 90.00 |

现金汇总（总现金 / 冻结 / 可用）25,310.00 / 19,000.00 / 6,310.00。每条验收都从场景 S 开始，调用均通过 MCP 客户端，未注明时 `accountId` 为 2、日期为 `2026-12-18`、不带费用。

1. **持仓返回可记录的张数和日期**
   **When** 调 `list_option_positions` **Then** QRTV 50P：`expirable` `true`、`expiryContracts` 3、`assignable` `true`、`assignChoices` 为 2 张 / 200 股和 3 张 / 300 股、`assignmentDateMax` `2026-12-18`、`exercisable` `false`；QRTV 60C：`assignable` `false`、`exercisable` `true`、`exerciseDateMax` `2026-12-18`；原有字段不变。

2. **put 被指派；部分被指派、其余作废**
   **When** 记 QRTV 50P 3 张被指派 **Then** `cashChange` 和 `frozenChange` 都是 `"-15000.00"`、`realizedPnl` `"0.00"`、`premium` `"370.00"`、`shares` 300、`stockCost` `"14630.00"`、`stockCostPerShare` `"48.7667"`；现金汇总 10,310.00 / 4,000.00 / 6,310.00；`list_stock_positions` 有 QRTV 一批 `ASSIGN_BUY` 300 股 `"14630.00"`。
   **When**（另起）记 50P 2 张、`2026-12-16`、费用 `"5.00"` **Then** `cashChange` `"-10005.00"`、`stockCost` `"9765.00"`、`stockCostPerShare` `"48.8250"`；再记 50P 剩余 1 张作废 → `realizedPnlTotal` `"130.00"`，现金汇总 15,305.00 / 4,000.00 / 11,305.00。

3. **call 被指派，指定股票批次**
   **When** 记 IXQZ 25C 1 张被指派，`selectedLots` [T2 100 股] **Then** `cashChange` `"2500.00"`、`frozenChange` `"0.00"`、`proceeds` `"2560.00"`、`soldCost` `"2200.00"`、`stockRealizedPnl` `"360.00"`、`lotMode` `SPECIFIED`、`soldLots` 只有 T2；现金汇总 27,810.00 / 19,000.00 / 8,810.00；IXQZ 剩 T1 100 股。
   **When**（另起）不带 `selectedLots` **Then** `lotMode` `FIFO`、`soldLots` 只有 T1、`stockRealizedPnl` `"-240.00"`。

4. **行权**
   **When** 记 QRTV 60C 1 张行权，费用 `"5.00"` **Then** `cashChange` `"-6005.00"`、`shares` 100、`stockCost` `"6080.00"`、`stockCostPerShare` `"60.8000"`；现金汇总 19,305.00 / 19,000.00 / 305.00。
   **When**（另起）记 IXQZ 26P 1 张行权，`selectedLots` [T2 100 股] **Then** `cashChange` `"2600.00"`、`proceeds` `"2510.00"`、`soldCost` `"2200.00"`、`stockRealizedPnl` `"310.00"`；现金汇总 27,910.00 / 19,000.00 / 8,910.00。

5. **一次作废多个，全部成功或全部不保存**
   **When** 一次作废 QRTV 40P 1 张、50P **2** 张 **Then** 422 `BATCH_EXPIRATION_REJECTED`，`failures` 只有 50P：`POSITION_CHANGED`，`持仓已变化（当前 3 张），请刷新后重试`；40P 仍在持仓，现金汇总不变。
   **When** 一次作废 QRTV 40P 1 张、60C 1 张 **Then** `count` 2，`realizedPnl` 分别 `"45.00"`、`"-75.00"`，`realizedPnlTotal` `"-30.00"`、`frozenChangeTotal` `"-4000.00"`，`tradedAtLocal` 都是 `2026-12-18T16:00:00`；现金汇总 25,310.00 / 15,000.00 / 10,310.00。
   **And** 用相同参数再调一次 → 422，两项都是 `NO_POSITION_TO_EXPIRE`，不产生新记录。

6. **后端拒绝原样返回（都不产生记录）**
   **When** 调用下列各项 **Then** 都返回失败，带 HTTP 422、`code` 和中文信息：
   - 时钟 12-18 17:29，作废 40P → `BATCH_EXPIRATION_REJECTED`，`failures` 为 `EXPIRY_TOO_EARLY`，`到期日（2026-12-18）美东 17:30 起才能作废`
   - 时钟 12-18 15:59，50P 3 张被指派 → `ASSIGNMENT_DATE_INVALID`，`指派日期为今天时，美东 16:00 之后才能记录`
   - 50P 3 张被指派，日期 `2026-12-19` → `ASSIGNMENT_DATE_INVALID`，`指派日期不能晚于到期日（2026-12-18）`
   - 60C（多头）被指派 → `ASSIGN_LONG_POSITION`；50P（空头）3 张行权 → `EXERCISE_SHORT_POSITION`
   - 50P 1 张被指派 → `CLOSE_NOT_WHOLE_LOTS`，`必须一次被指派整笔开仓：最早一笔是 2 张，可为 2 张或 3 张`
   - 25C 被指派，`selectedLots` [T2 50 股] → `STOCK_LOTS_INVALID`，`所选批次合计 50 股，需要 100 股`

7. **防重复（规则 5）**
   **Given** 账户 3 入金 10,000.00，STO QRTV 2026-12-18 45P 两笔各 1 张，实收 40.00、42.00；已记 1 张被指派，日期 `2026-12-16`（记作 G1）
   **When** 用相同参数再调一次，再把日期改为 `2026-12-17` 调一次 **Then** 两次都返回 `DUPLICATE_SUSPECTED`，带 G1 的 id 和日期，不产生新记录，现金汇总仍为 5,582.00 / 4,500.00 / 1,082.00。
   **When** 日期 `2026-12-17` 加 `allowDuplicate: true` **Then** 成功，现金汇总 1,082.00 / 0.00 / 1,082.00，QRTV 持股 200 股、成本 `"8918.00"`。

8. **超时与没有运行**（单元测试，模拟 HTTP）
   **Given** 写入请求超过 15 秒没有返回，或返回 500 **When** 调三个新工具 **Then** 都返回失败，含规则 7 的提示，只发过一次写入请求。
   **Given** 被指派 / 行权的查重请求超时或返回 500 **Then** 返回失败，没有发出写入请求。
   **Given** 后端没有运行 **Then** 返回 Q286 的中文提示（含地址），不含异常堆栈。

9. **工具列表、说明和参数**
   **When** 客户端列出工具 **Then** 共 14 个，原有 11 个的参数不变；三个新工具的说明各含规则 8 中适用于它的每一点；所有工具说明中不再有"到网页记录被指派 / 行权"或"本 MCP 没有这个工具"。
   **And** 费用传数字 `5`、给被指派传 `lotTradeIds`、给作废传 `note` → 参数被拒，不发请求。

10. **（人工，用户验收）**
    **Given** 已重新构建 MCP 并重启投资分析会话，用测试账户 **When** 说"QRTV 的期权到期了，处理一下" **Then** Claude 先问是被指派、行权还是作废，不调用写工具；回答"被指派"后复述并在确认后记入，没有再录股票买入，网页上的记录与网页录入的相同。

## 边界情况
- **提前被指派 / 行权**：到期日前任何日期都可以；不检查周末和假日，与网页相同。
- **晚记**：日期可以是很久以前。若之后已有的平仓、卖出或现金因此不成立，后端拒绝并指出是哪一笔，原样返回。
- **已误记作废，再记被指派 / 行权**：后端返回"…已于…到期作废；如果实际是被指派，请先删除该到期作废"，原样返回，AI 请用户到网页删除。
- **股票不足**（call 被指派 / put 行权）：后端返回 `SHARES_INSUFFICIENT` 或 `COVERAGE_INSUFFICIENT`，原样返回。不要为了通过而补录股票，先与用户核对。
- **同一天既得到又交出同一标的的股票**：先记得到股票的那一笔（同为 16:00，按录入顺序）。
- **put 被指派或 call 行权带了 `selectedLots`**、批次重复或不属于该标的：后端拒绝，原样返回。
- **同一作废请求里合约重复、空数组**：后端返回 400，原样返回。
- **同一合约在两个账户**：各记各的，作废不能跨账户一次提交。

## Out of Scope
- 后端、前端的任何改动
- MCP 的修改 / 删除工具（Q291）；录入前预览（Q290）
- 由工具根据行情判断或建议结果；自动处理已到期持仓
- 选择哪一笔期权批次被指派 / 行权（Q260）
- 现金结算的指数期权；拆股（FEAT-028）
- 原有写工具的超时提示和查重行为
- 连接券商、向券商发出行权指令或任何真实订单

## Open Questions
无。Q312–Q314 已定（全部按建议 A，用户 2026-12-04，见 `docs/decisions.md`）。

## Implementation Notes
### Backend（MCP server，backend-dev）
没有改 `backend/`，没有新的 REST API。

**改动**
- 新增 `mcp/src/optionEvents.ts`（3 个写工具的处理逻辑）、`mcp/test/optionEvents.test.ts`
- `mcp/src/server.ts`：注册 3 个工具（规则 8 的说明）；改股票写工具、`record_option_close`、`list_option_positions` 的说明
- `mcp/src/tools.ts`：`list_option_positions` 增加规则 3 的 9 个字段；翻页查重提取为 `findInAllPages`，与 `stocks.ts` 共用（股票工具行为不变）
- `mcp/src/backend.ts`：`unreachable` 增加 `notSent`（连接没有建立）
- `mcp/README.md`、`docs/architecture.md` 的 MCP 一节；已有测试中的工具数和旧说明断言

**设计决定**
- 三个工具的说明都短于 2048 个字符（有单元测试）：有的客户端会截断更长的说明。a、b、d、c 放在最前。作废没有股票、日期、费用、批次，所以 e 改为"有股票交割就不是作废"，f 改为固定的记录时间，不含 h、i
- 连接没有建立（如 ECONNREFUSED）→ Q286 提示。写请求超时、断线、5xx、或返回了非 JSON 的非 4xx 响应 → 规则 7 的提示（5xx 放在 `hint` 中，后端错误体原样保留）
- 查重的合约由后端筛选（标的大小写、`50` / `50.00` 由后端规范化），MCP 只再比较类型和张数；标的、到期日或行权价为空白时跳过查重，由写接口报错

**已知限制**
- 同时（并行）发出两次相同的调用时，两次查重都可能查不到对方；此时只靠后端的整笔批次和持仓检查
- 更新后需重新构建并重启会话，见 README
