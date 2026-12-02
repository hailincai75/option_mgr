# FEAT-054 测试报告

- **测试日期:** 2026-12-01
- **结论:** Verified
- **后端集成测试:** backend/src/test/java/com/optionmgr/systemtest/Feat054StockLotsAcceptanceSystemTest.java（13）、Feat054StockLotsBoundarySystemTest.java（14）、Feat054StockLotsMigrationSystemTest.java（1）；共用 Feat054StockLotsSystemTestBase.java
- **E2E 测试:** e2e/tests/feat-054-choose-stock-lots.spec.ts（10）

## 运行结果
| 层 | 命令 | 结果 |
|----|------|------|
| 后端全部测试 | `gradlew.bat build` | BUILD SUCCESSFUL，1778 个测试 0 失败（其中 FEAT-054 系统测试 28） |
| 前端 | `npm run lint && npm run typecheck && npm test` | lint 0 警告；typecheck 通过；59 个文件 878 个测试全部通过 |
| E2E（本需求 + 受影响） | `npx playwright test` feat-054 / feat-011 / feat-040 / feat-041 | 65 个；第一次 64 过 1 失败（feat-041 AC5，测试仍按旧的 FIFO 重新匹配，见下）；更新断言后复跑该用例通过 |

**受影响 E2E spec 的选取（grep 依据）：**
- feat-011：断言 `+74.51`，以及"删除被用到的转入"
- feat-040：AC13 "删除被用到的转入 S1"（`+74.51` / `+141.18`）
- feat-041：被指派对话框说明文字（frontend-dev 已改），AC5 "改 2 张成功 1,650.00"（FIFO 重新匹配）
- feat-013 / feat-014 未选入：
  - feat-013 断言的是 put 被指派的说明文字，没有改
  - feat-014 只断言 `exercise-explanation` 可见、是否含 put 覆盖提示，没有断言被改动的原文

## 验收标准结果
| # | 验收标准 | API 测试 | E2E 测试 | 备注 |
|---|---------|---------|---------|------|
| 1 | 表单列出批次、默认 FIFO | Pass | Pass | 可选批次与契约示例逐字段一致；改时间后重新取 |
| 2 | 卖出指定低成本批次 +112.00 | Pass | Pass | 现金 8,981.00；批次剩 T1 300 4,314.00、A1 200 1,176.00；合计 0 时提交不可用 |
| 3 | 不改默认时与现在相同 −738.00 | Pass | Pass | FIFO 出库也保存所扣批次 |
| 4 | call 被指派交出指定批次 +381.00；不改默认 −2,169.00 | Pass | Pass | 现金 10,381.00；剩 T1 300 股，每股 14.3800 |
| 5 | put 行权交出指定批次 +152.00 | Pass | Pass | 现金 9,021.00 |
| 6 | 所选批次校验（每项都不保存） | Pass | Pass | 不存在 / 只剩 300 / 覆盖不足 / 乙的批次 / 重复 / [] / 合计 200 需要 300；前端原文显示、保留输入 |
| 7 | 重放使用保存的批次 | Pass | Pass | 补录扣走 → "当时只剩 50 股"；删除被指派 → "已被删除"（E2E 在删除对话框）；补录更早转入不重新匹配 |
| 8 | 修改卖出的所选批次；被指派不能修改 | Pass | Pass | 审计"被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）" |
| 9 | 已有数据不变 | Pass | — | 只能在迁移层验证：撤销 V20/V21 后重跑，读接口、ID、回填行完全一致；S4 +74.84；S1 改到 11-04 后 S4 不变 |
| 10 | 显示与全部账户 | Pass | Pass | 列表 / 已平仓标"指定"；全部账户没有卖出 / 被指派 / 行权按钮，写接口只读，lot-choices 返回 NOT_SUPPORTED |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| 字段校验：[null]、tradeId 缺失 / 0、shares 0 / −1 / 1.5 / 过大、超过 1000 项、BUY / TRANSFER_IN 带批次、非数字 | Pass | |
| put 被指派 / call 行权带 selectedLots → 400 | Pass | |
| 可选批次：同一时间排序、不扣之后出库、转入 00:00、空列表、参数错误 | Pass | |
| /{id}/lot-choices：排除自身、改时间、非 SELL → 422、404、别的账户 | Pass | |
| 同一时间：16:00 指派买入可被之后录入的 16:00 卖出选中，15:59 不行 | Pass | |
| 一个批次多次部分扣（Q87：3.33 / 3.34 / 3.33） | Pass | |
| 新 FIFO 出库扣到之后出库已选的股数 → 拒绝；改为指定后成功 | Pass | |
| 修改批次来源：时间 / 股数 → 拒绝；只改金额 → 成本按比例变 | Pass | |
| 删除卖出 / 删除 call 被指派后批次恢复，审计 before 带所选批次 | Pass | |
| PUT lotMode 各种组合、没有修改的判断 | Pass | 之前 SPECIFIED 不带批次时返回 `shares=股数不能为空`，与契约不符；backend-dev 已在实现阶段修好，复测通过 |
| put 行权 FIFO、合计不符 | Pass | |

## 按 Q296 更新的旧测试（结果按需求变化，不是放宽断言）
- **系统测试**
  - `Feat011StockTradesSystemTest`
    - ac8EditTransferIn：+74.51 → +74.84
    - ac9DeleteTransferIn：删除被用到的转入现在被拒，改为先删 S4 再删 S1
  - `Feat040StockPnlInSummariesSystemTest.ac13DeleteUsedLot`：删除被拒，合计保持 +141.51
  - `Feat041CallAssignmentSystemTest`
    - ac5_laterSaleBlocks：FIFO 2 张被拒 → 指定 S1 50 + S2 150，交出成本 1,750.00
    - ac7_earlierTransferRematches：补录更早的转入后不再重新匹配，交出成本 2,550.00、+235.00
  - `Feat051CloseLotsMigrationSystemTest`：同时撤销 / 重跑 V20、V21
- **E2E**
  - feat-011：AC8、AC9
  - feat-040：AC13 删除被用到的转入
  - feat-041：AC5，同上 ac5

## 发现的 Bug
- 无（实现阶段发现的 PUT SPECIFIED 字段错误已由 backend-dev 修复，复测通过）

## 疑问 / 需求不清楚的地方
- 所选批次校验 a–e 的检查顺序有两种读法："按规则逐项"或"按批次逐条"。测试里每个请求只有一个违规，所以不依赖这一点。
- 可选批次 / 被指派对话框里，所选股数超过剩余、或合计不等于需要的股数时，前端不在本地拦截，提交后显示后端原文。测试按这个行为写，需求里没有要求前端拦截。
- 验收 9 只能在迁移层模拟（契约已说明）。
