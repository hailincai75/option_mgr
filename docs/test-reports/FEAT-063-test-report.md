# FEAT-063 测试报告

- **测试日期:** 2026-12-11
- **结论:** Verified（首轮因 BUG-009 判为 Failed；修复后复测通过）
- **后端集成测试:** `backend/src/test/java/com/optionmgr/systemtest/Feat063UnrealizedOnPnlSystemTest.java`（14 个）
- **E2E 测试:** `e2e/tests/feat-063-unrealized-on-pnl-page.spec.ts`（10 个）

全部使用虚构标的（IXQZ、ZEXA、QRTV）。E2E 使用隔离端口（后端 18080+i / 前端 15173+i，`e2e` profile，内存 H2），未使用 8080 / 5173，未碰 `backend/data`、`.env`，未调用真实行情（使用假行情源 + test-support tick / refresh）。

## 验收标准结果
| # | 验收标准 | API 测试 | E2E 测试 | 备注 |
|---|---------|---------|---------|------|
| 1 | 账户 A 全部时间：已实现不变（2 笔 −30.00）；未实现 +90.00 / +200.00 / +290.00、行情 2026-12-11 10:00、1 个无报价 | Pass | Pass | API 用整个 JSON 比较（见"疑问"中 ZEXA 覆盖股的说明） |
| 2 | 已实现 + 当前未实现 −90.00 / +350.00 / +260.00，有规则 5 说明 | Pass | Pass | E2E 还检查了颜色（正绿负红）、不显示市值（Q342）、两个表格列不变 |
| 3 | 与持仓页顶部合计一致 | Pass | Pass | API：`unrealized` = `unrealized-summary`（除行情时间）= 持仓 OK 行之和。E2E：点标题跳到持仓页，数字相同 |
| 4 | 选 12-01 ~ 12-11：已实现 1 笔 −180.00；未实现不变；改为灰字提示；清除范围后恢复 | Pass | Pass | 只传开始或只传结束日期也为 `null`（Q339）；空串参数视为没传；全空白参数返回 400（契约更正） |
| 5 | 刷新行情后 P1 mark 2.50：+160.00 / +360.00；和 −20.00 / +330.00；已实现不变 | Pass | Pass | E2E 在持仓页点"刷新行情"后回到盈亏页，确认页面没有整页刷新；行情时间显示 10:05 |
| 6 | P2 手动 mark 0.40：+110.00 / +310.00，未计入提示消失；和 −70.00 / +280.00 | Pass | Pass | E2E 在持仓页用 mark 弹窗设置；API 还验证了清除 mark 后恢复 |
| 7 | BTC P1 320.00：已实现 3 笔 +60.00；期权未实现 0.00、合计 +200.00；和同 AC2 | Pass | Pass | |
| 8 | 账户 B +50.00 / 0.00 / +50.00；全部账户 +140.00 / +200.00 / +340.00；和 −40.00 / +350.00 / +310.00；不分账户 | Pass | Pass | 全部账户时点标题跳到全部账户的持仓页 |
| 9 | FEAT-062 调整后合约 ZEXA1 5C +13.80 计入，与持仓页一致 | Pass | Pass | |
| 10 | 空账户：三项 0.00、无提示、行情时间 `—` | Pass | Pass | API 还验证了：行情拉取过之后新建的空账户，行情时间是全系统最近一次成功拉取的时间 |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| 已到期未处理（STO 12-04 40P） | Pass | 提示变为"1 个持仓无报价、1 个持仓已到期待处理，未计入"，该持仓不计入未实现和"和"；作废后计入 2026-12 已实现，提示里的"已到期"部分消失 |
| 到期日当天的持仓 | Pass | 照常计入未实现（+25.00） |
| 行情拉取失败 | Pass | 沿用上次报价，行情时间仍为 10:00 |
| 写操作后立即反映（无缓存） | Pass | 卖出 QRTV 后，股票已实现 +450.00、股票未实现 0.00 |
| 持仓页到期过滤参数 | Pass | 不影响 `unrealized`（Q158） |
| 盈亏汇总接口 500 | Pass | 页面显示 `pnl-error`，不显示未实现数字 |

## 因 pnl-summary 新增顶层字段而更新的旧测试
用 grep 查找了按固定字段集合或整个 JSON 断言 `pnl-summary` 的地方（系统测试和 E2E / MCP spec）：

**系统测试**
- `Feat035AllAccountsAcceptanceSystemTest` AC7：
  - 原来整体比较 ALL 的响应，改为比较已实现部分；
  - 新增 `unrealized` / `realizedPlusUnrealized` 的一致性检查：和 = 78.05 / 230.00 / 308.05；11 月范围下"和"为 `null`。
- `Feat046AllAccountsListsAcceptanceSystemTest` AC5：同上，比较已实现部分，并加一致性检查。
- `Feat062SplitOptionSystemTest` AC2："期权已实现汇总不变"改为只比较已实现部分。
- `Feat040StockPnlInSummariesSystemTest` AC13：按 backend-dev 的提示，比较前去掉两个新字段（新增无报价的股票会使快照变化，这是预期行为）。
- 公共 helper 放在 `Feat035AllAccountsSystemTestBase`：`realizedPart`、`assertPnlUnrealizedConsistent`。

**E2E**
- `feat-056-mcp-quotes` 的 `books()`：原来整体比较 `/api/pnl-summary`，而 `refresh_quotes` 会改变未实现快照，所以改为只比较已实现部分。
- MCP `get_period_pnl`（feat-057）用白名单取字段，不受影响，原样通过。

**检查过、无需修改**
- Feat011：只比较 `option` 部分。
- Feat033：比较同一账户前后的快照，没有行情变化。
- Feat035 边界"新建空账户"：数据没有变化。
- Feat051 / 054 迁移测试：重启前后数据相同。

## 与本需求无关的测试代码修正（E2E 使用真实时钟导致日期漂移）
- `feat-033-accounts`"平仓对话框打开时切换账户"：
  - 原因：种子数据里的 11-20 到期 put 按真实今天已经过期，没有平仓按钮。
  - 修改：在这个用例里把今天固定为 2026-11-13。
- `feat-040` AC11：
  - 原因：真实今天 12-11 距 12-18 不到 7 天，"7 天内到期"变成 1。
  - 修改：和本文件已有的 `inNov2026` 写法一样，按真实日期计算期望的"7 天内到期 / 已过期"个数。

## 运行结果
- MCP：`npm run typecheck` 通过；`npm test` 7 个文件 / 328 个测试通过（`get_period_pnl` 不受影响）。
- 后端：`gradlew.bat build` BUILD SUCCESSFUL，共 1,934 个测试，0 失败（含 Feat063 14 个，以及上述更新过的类）。
- 前端：
  - `npm run lint`、`npm run typecheck` 通过；
  - `npm test` 66 个文件 / 930 个测试中 **1 个失败（BUG-009）**。
  - 复测（BUG-009 修复后）：lint、typecheck 通过；`npm test` 66 个文件 / 930 个测试全部通过。
- E2E：
  - feat-063：10 个全部通过。
  - 受影响的 25 个 spec：
    - 首轮 327 通过、2 失败。两者都是上面所说的真实时钟日期漂移，与 FEAT-063 无关。
    - 修正后单独复跑这 2 个用例，通过。

### E2E spec 选择与 grep 依据
在 `e2e/tests/` 中 grep 了三组关键词：
- 盈亏页 testid / 路径：`pnl-total|pnl-error|pnl-note|pnl-empty|pnl-symbol-row|pnl-month-row|/pnl-summary`；
- REST / MCP：`api/pnl-summary|get_period_pnl`；
- 改动过的刷新时机：`market-data-refresh|position-mark-set` 中涉及未实现合计的 feat-017。

选中的 spec：006、008、011、012、013、014、015、017、023、028、031、033、035、038、040、041、046、047、053、055、056、057、058、061、062（加 feat-063）。比"2–5 个"的规则宽，因为协调者要求按 grep 覆盖盈亏页相关的全部 spec。

## 发现的 Bug
- **BUG-009（frontend，已修复并复测通过，Closed）**：`marketDataRefresh.test.ts` 精确列出 `refreshQuotes` 让哪些查询失效，没有加上 FEAT-063 新增的 `['pnl-summary']`。
  - 功能本身正确（规则 7，E2E AC5 / AC6 已验证）。
  - QA 不能改 dev 的单元测试，请 frontend-dev 更新该断言。

## 疑问 / 需求不清楚的地方
- **场景 U 无法按原样录入：** 账户 A 卖出 ZEXA call（R2、P1）但没有持有 ZEXA 股票，系统要求 call 有股票覆盖（FEAT-039，返回 `COVERAGE_INSUFFICIENT`）。
  - QA 的做法：在账户 A 加一笔转入 100 ZEXA、成本 5,000.00，现价 50.00，所以未实现为 0.00。这样页面上显示的所有数字都与需求一致。
  - 唯一的差别：API 响应中 `stock` / `total` 的 `marketValue` 和 `includedCount` 与契约示例不同（例如股票市值 10,200.00、计入 2 个），页面不显示这两个值（Q342）。
  - 已解决：PM 已按此做法修正场景 U（账户 A 补转入 100 ZEXA、成本 5,000.00、现价 50.00）。
