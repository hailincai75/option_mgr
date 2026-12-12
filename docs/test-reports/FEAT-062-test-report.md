# FEAT-062 测试报告

- **测试日期:** 2026-12-08
- **结论:** Verified
- **后端集成测试:**
  - `backend/src/test/java/com/optionmgr/systemtest/Feat062SplitOptionSystemTest.java`：验收标准，13 个测试
  - `backend/src/test/java/com/optionmgr/systemtest/Feat062SplitOptionBoundarySystemTest.java`：边界，16 个测试
  - 共用基类 `Feat062SplitOptionSystemTestBase.java`
  - 迁移撤销脚本 `V23SplitOptionUndo.java`
- **E2E 测试:** `e2e/tests/feat-062-split-option-adjustment.spec.ts`，11 个测试

## 运行结果
- **后端 `gradlew.bat build`：** 成功，172 个测试类、1,891 个测试，0 失败。
- **前端 `npm run lint && npm run typecheck && npm test`：** 通过，Vitest 65 个文件、927 个测试。
- **E2E：** 66 个全部通过，用隔离端口 18080+ / 15173+。
  - 本需求：feat-062，11 个。
  - 受影响的已有 spec（下文"受影响 spec 的选取"写明依据）：
    - feat-028：9 个
    - feat-002：19 个
    - feat-005：13 个
    - feat-051：14 个

## 验收标准结果
| # | 验收标准 | API 测试 | E2E 测试 | 备注 |
|---|---------|---------|---------|------|
| 1 | 试算：100 → 12 股、零股 0.5000（40.00）；期权区 ZEXA 5C 空头 1 张，预填 ZEXA1，结转开仓净额 13.80（每张 13.80），每张交割 12 股、现金未定，覆盖 12 股；不产生记录 | Pass（`ac1_preview`：`options[0]` 与契约示例 JSON 完全一致） | Pass（AC1 / AC2） | 需求中的"开仓价 0.15"系统里没有存，按开仓净额核对（契约"已确认做法 4"） |
| 2 | 保存：ZEXA 12 股、960.00、覆盖 12、可用 0；ZEXA1 5C 空头，批次时间 11-25 10:00、开仓净额 13.80；"拆股移除"已实现 0.00，另有"拆股调整开仓"；已实现汇总和现金不变 | Pass（`ac2_save`） | Pass（AC1 / AC2） | 另核对：保存不写审计、不产生现金流水、已平仓不变 |
| 3 | 覆盖检查：卖出 1 股被拒；STO 10C 被拒（需要 100 股，可用 0） | Pass（`ac3_coverage`） | — | |
| 4 | 按交割物估值：现价 40 → 0.00 / +13.80，标"按交割物估值、交割现金未定"；现价 45 → −40.00 / −26.20；无报价显示"无报价"；Greeks 显示"—"，不计入组合 | Pass（`ac4_deliverableValuation`） | Pass（AC4 / AC5；AC4 现价 45 / 无报价） | greeks-summary 的 `adjustedCount` 为 1，`excludedLabel` 为"1 个调整后合约不算 Greeks，未计入" |
| 5 | 交割现金 22.50 → −2.50 / +11.30，审计"— → 22.50"；手动 mark 0.10 → −10.00 / +3.80；清除 mark 后回到 −2.50 | Pass（`ac5_deliverableCashAndManualMark`） | Pass（AC4 / AC5，通过页面操作） | |
| 6 | BTC 实付 5.00 → 已实现 +8.80、释放覆盖；作废 → 已实现 +13.80；被指派被拒 | Pass（`ac6_close` / `ac6_expire` / `ac6_assignmentRejected`） | Pass（AC6 BTC、AC6 作废） | `bySymbol` 中 ZEXA1 的平仓计入 ZEXA |
| 7 | 账户 4（put 与多头）：ZEXA 2 股；两条"拆股移除"；5P 开仓净额 +20.00、冻结 500.00；3P 开仓净额 −8.00；现价 40 时 5P −20.00 / 0.00，3P 0.00 / −8.00；现金不变 | Pass（`ac7_putAndLong`） | Pass（AC7） | |
| 8 | 1 : 2 → 每张交割 200 股、覆盖 200；新代码为空或为 ZEXA 时拒绝 | Pass（`ac8_forwardSplit` / `ac8_newSymbolValidation`） | Pass（AC8 新代码校验） | |
| 9 | 修改或删除 11-25 的 STO 被拒（期权 R7）；删除合股后全部恢复；ZEXA1 已作废时删除被拒 | Pass（`ac9_lockAndDelete` / `ac9_deleteAfterExpiration`） | Pass（AC9） | 删除审计的 `before.options` 与契约一致 |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| 新代码已存在：试算给出 `newSymbolProblem`，保存返回 422；改用 ZEXA2 后成功 | Pass | 后端、E2E 都覆盖 |
| 填了不受影响合约的调整项：保存返回 422 ADJUSTMENT_INVALID，试算忽略该项 | Pass | |
| 新代码字段 400：非法字符、超过 10 位、同一合约填两次、行权价为 0；试算时新代码为空或等于标的也返回 400 | Pass | |
| 新代码规范化：" zexa1 " 保存为 ZEXA1 | Pass | |
| 多头两个批次按 FIFO 结转（开仓时间不变，`originalNetAmount` −2.00 / −3.00，带 `carriedFrom`）；选第二批平仓，已实现 1.00 | Pass | |
| 在调整后合约上新开仓 → OPTION_ADJUSTED_CONTRACT_OPEN；调整到期日 → NOT_DELIVERABLE；同代码的其它行权价按普通合约 | Pass | |
| 对 SPLIT_REMOVE / SPLIT_OPEN 做 PUT / DELETE → OPTION_TRADE_FROM_SPLIT | Pass | |
| 期权 R7 锁定：09:30 被拒，09:31 允许（含调整后合约的平仓） | Pass | |
| 拆股时点之后受影响合约还有记录 → LATER_OPTION_RECORDS（保存和试算都是） | Pass | FEAT-028 的 AC6 系统测试和 E2E 也改为这个新行为 |
| ZEXA1 已平仓时删除合股被拒；设置过交割现金不影响删除 | Pass | |
| 交割现金：字段校验、普通合约或不存在的合约返回 NOT_FOUND、ALL 账户只读、同值不写审计、null 回到"未定"（审计 22.50 → —）、0.00 时标签为"每张 12 股" | Pass | |
| 1000 : 1 → 每张交割 0 股，标签"调整后（每张现金）"，覆盖 0 | Pass | |
| 期权交易列表：action / symbol 筛选、ALL 账户、非法 action 的文案 | Pass | |
| SPLIT_* 不进已平仓、不计汇总笔数；ZEXA1 作废后归入 ZEXA | Pass | |
| 普通合约行的新字段取默认值 | Pass | |
| 股票交易列表展开合股行，显示期权调整明细 | Pass | E2E |
| 交割现金对话框校验（负数、3 位小数），提示在对话框内显示 | Pass | E2E |

## 对已有测试的修改（均为 QA 自己的测试）
- **FEAT-028 的 R6 取消后：**
  - `Feat028StockSplitSystemTest` 的 AC6 和 `Feat028StockSplitBoundarySystemTest` 的期权部分，改为结转、SYMBOL_REQUIRED、LATER_OPTION_RECORDS 和期权 R7 锁定。
  - `feat-028-stock-split.spec.ts` 的 AC6 同样改为新行为。
- **契约修订带来的修改：**
  - `Feat002TradeListSystemTest` 和 `Feat014ExerciseSystemTest`：action 非法值文案加上 SPLIT_REMOVE、SPLIT_OPEN。
  - Feat019（两个类）、Feat047（两个类）和 Feat052 验收（它复用 FEAT-019 的字段列表）：greeks-summary 加上 `adjustedCount`。
- **迁移测试：**
  - `Feat051CloseLotsMigrationSystemTest` 和 `Feat054StockLotsMigrationSystemTest` 的最新迁移改为 V23。
  - 撤销顺序：先 V23（`V23SplitOptionUndo`），再 V22 及更早。

## 受影响 spec 的选取
用 grep 在 `e2e/tests/` 查本次改动涉及的 testid 和文字：
- **选中：**
  - `split-modal|split-preview`：只命中 feat-028 和 feat-062。
  - `trade-filter-action`：feat-002 断言非法 action 时的提示，而前端改过 TradeFilterForm 和 tradeListFilters。
  - `audit-row` 和 `audit-cell-*`：feat-005 用到，而前端改过 AuditTable 和 AuditLogPage。
  - feat-051：前端改了 CloseLotPicker 中 `carriedFrom` 的显示（协调者确认）。
- **不选：**
  - R6 文案和 `STOCK_SPLIT_OPEN_OPTIONS`：在 e2e 中没有命中。
  - feat-006：已平仓的 action 文案没有变。
  - feat-019 / 047：旧场景里没有调整后合约。
  - feat-043：协调者确认不用跑。

## 发现的 Bug
- 无

## 疑问 / 需求不清楚的地方
- 无。"开仓价 0.15"已按"已确认做法 4"改为核对开仓净额。
