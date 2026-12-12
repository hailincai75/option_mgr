# FEAT-028 测试报告

- **测试日期:** 2026-12-08
- **结论:** Verified
- **后端集成测试:** backend/src/test/java/com/optionmgr/systemtest/Feat028StockSplitSystemTest.java（验收 1–10，12 个）、Feat028StockSplitBoundarySystemTest.java（边界，19 个）、Feat028StockSplitSystemTestBase.java（场景 S 与工具）
- **E2E 测试:** e2e/tests/feat-028-stock-split.spec.ts（9 个）

## 运行结果
| 检查 | 结果 |
|------|------|
| `gradlew.bat build`（全部后端测试） | BUILD SUCCESSFUL：168 个测试类、1,849 个测试，0 失败 / 0 错误 / 0 跳过 |
| 前端 `npm run lint && npm run typecheck && npm test` | lint、typecheck 通过；Vitest 62 个文件、908 个测试全部通过 |
| E2E（本需求 + 受影响 spec，隔离端口 18080+ / 15173+，e2e profile，内存库） | 72 个全部通过：feat-028 9、feat-011 17、feat-054 10、feat-059 5、feat-040 22、feat-048 9 |

受影响 spec 的选择依据（在 `e2e/tests/` 里 grep 本次改动的 testid / DOM）：
- feat-011：用到 `stock-lot-source`、`stock-position-sell`、`stock-cell-type/-shares/-amount`、`stock-delete-*`。
- feat-054：用到 `stock-lot-source`、`stock-expand`、`closed-sold-lot-row`。
- feat-059、feat-048：用到 `stock-position-lots`；展开区多包了一层并新增零股表。
- feat-040：用到 `closed-sold-lot-row`；已平仓股票行能否展开的判断改了。

## 验收标准结果
| # | 验收标准 | API 测试 | E2E 测试 | 备注 |
|---|---------|---------|---------|------|
| 1 | 试算 8 : 1：124 → 15、零股 0.5000 成本 39.13；T1 90 → 11 860.87 78.2609；T2 34 → 4 272.00 68.0000；不产生记录 | Pass | Pass | 后端整体快照比较，确认试算不写任何数据 |
| 2 | 记 8 : 1：15 股 1,132.87 75.5247、零股 0.5000 待入账；批次与零股行；现金 4,848.00；交易列表"合股 8 : 1"；已平仓 / 汇总、T1/T2/S1 不变 | Pass | Pass | 包括批次标签和悬停文字"2026-12-07：90 股 → 11 股"；保存拆股不写流水和审计 |
| 3 | 12-11 入账 46.00（12-10）→ +6.87、零股现金 +46.00、现金 4,894.00；改 40.00 → +0.87、4,888.00、审计"46.00 → 40.00"；删除 → 4,848.00、回到待入账 | Pass | Pass | 已平仓行、2026-12 股票已实现、首页、流水描述"零股现金 0.5000 股 ZEXA（合股 8 : 1）" |
| 4 | 1 : 2 → 248 股 1,172.00 4.7258；T1 180 900.00、T2 68 272.00；没有零股 | Pass | Pass | |
| 5 | 账户 3 只有 5 股：8 : 1 → 0 股 + 零股 0.6250、成本 50.00；入账 4.00 → −46.00、现金 +4.00、ZEXA 不再显示 | Pass | Pass | `positionCount` 0；按标的汇总里没有 ZEXA；0 股行没有卖出、拆股按钮；账户 2 不受影响 |
| 6 | 有未平期权 → R6；09:30 BTC 后可记；09:31 BTC → R6 | Pass | Pass | 错误显示在提交按钮上方，输入保留 |
| 7 | R1、R2、R5、R4、R10，均不产生记录 | Pass | Pass | 试算与保存都测 |
| 8 | 补录 12-01 买入、补录 12-07 09:30 卖出、改 S1、删 T2 → R7；12-07 10:00 卖出 15 股扣 T1 11 + T2 4，零股不变；改为 16 股 → 持股不足 | Pass | Pass | |
| 9 | 有之后的卖出 → R8；零股已入账 → R9；删入账后删合股 → 恢复 124 股、1,172.00、4,848.00，审计有删除 | Pass | Pass | E2E 还覆盖了改备注和审计 |
| 10 | 现价 90.00：市值 1,350.00、未实现 +217.13；T1 11 股 78.2609 +129.13 标签合股 8 : 1；T2 4 股 +88.00；全部账户数字相同、没有录入 / 修改 / 删除按钮 | Pass | Pass | 全部账户下 8 个写 / 读接口按契约被拒（`ALL_ACCOUNTS_READ_ONLY` / `ALL_ACCOUNTS_NOT_SUPPORTED`） |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| 请求校验（比例 0 / 1001 / 1.5 / −2 / 缺失、生效日、标的、备注；非数字、日期不存在 → BAD_REQUEST；先报字段错误再查 R1；标的转大写） | Pass | |
| R2 边界：09:29 可记前一天；09:30 整可记当天 | Pass | |
| R3：没有持股；只在 09:31 之后买入 | Pass | |
| 调整后 10,000,000 股可以；12,400,000 股被拒 | Pass | |
| 生效日 00:00 的转入、09:30 整的买入在拆股之前（参与分配、被锁定）；09:31 的不调整、可改可删，不能改进锁定范围；同一时间拆股排在上面；类型 / 日期筛选 | Pass | |
| 暂定做法 1：非最早批次调整后 0 股，成本并入最早一批 | Pass | |
| 重放后被拒：持股不足、所选批次不够、覆盖不够；1 : 2 后覆盖足够 | Pass | |
| 拆股之后的可选批次为调整后的值；拆股记录不能当批次 | Pass | |
| 多次拆股（12-03 1 : 3、12-07 8 : 1）；补录更早的拆股 → R7；只能删最近一次（R8） | Pass | |
| R6：已过到期日未处理的期权也算，多张期权的描述文字；期权补录 / 修改 / 删除的 R6 文案 | Pass | |
| R7：删除拆股前的被指派 | Pass | |
| 零股入账：校验、404、0.00（全记亏损，0.00 也写流水）、R11、没有修改、R10、通用股票接口拒绝改 / 删 | Pass | |
| 没有零股时不能入账；修改 / 删除入账导致现金不足 | Pass | |
| 改备注、审计；只能改备注；404 / 400；其它账户看不到 | Pass | |
| 未知类型的报错文案、已平仓的方向筛选不接受 FRACTION_CASH、拆股本身不进已平仓 | Pass | |
| 迁移：`Feat051CloseLotsMigrationSystemTest`、`Feat054StockLotsMigrationSystemTest` 加上 V22 后已有数据不变 | Pass | 新增 `V22StockSplitUndo.java`，两个测试先撤销 V22 再撤销后面的版本 |

## 为配合本需求改动的已有 QA 测试
- `Feat011StockTradesSystemTest`、`Feat014ExerciseSystemTest`、`Feat041CallAssignmentSystemTest`：未知类型的报错文案按契约加上 `SPLIT、FRACTION_CASH`。
- `Feat051CloseLotsMigrationSystemTest`、`Feat054StockLotsMigrationSystemTest`："最新迁移"断言改为 V22，并先撤销 V22。

## 发现的 Bug
- 无。

## 疑问 / 需求不清楚的地方
- 验收 2 的"T1、T2、S1 不变"按契约逐字段断言，包括 `editable` / `deletable`。被锁定的记录仍返回原值，修改 / 删除时由后端以 R7 拒绝。目前实现与契约一致。
- E2E 中 R1（未来日期）、R5（8 : 8）可能是前端先挡下的，只断言对话框里出现了需求的文案。
- 修改 / 删除入账导致现金不足时，契约的文案示例时间点含糊，只断言了错误码和"可用现金不足：修改后" / "可用现金不足：删除后"的前缀。
