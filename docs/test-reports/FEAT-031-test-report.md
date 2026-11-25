# FEAT-031 测试报告

- **测试日期:** 2026-11-24
- **结论:** Verified
- **后端集成测试:** backend/src/test/java/com/optionmgr/systemtest/Feat031StatisticsSystemTest.java（27 个：验收 1–6 共 8 个、范围 7 个、账户 3 个、验收 9 / 修改 / 验收 10 共 3 个、边界 6 个）
- **E2E 测试:** e2e/tests/feat-031-statistics.spec.ts（9 个）

场景按需求：后端与浏览器时钟固定在 2026-11-24 10:00（美东）；虚构标的 IXQZ、QRTL、ZVNX；账户 A = 默认账户（id 1），账户 B = 乙账户。E2E 也固定时钟（经协调人确认可接受），所以"运行当天"= 2026-11-24，T8–T10 直接用需求里的到期日。没有调用真实外部服务。

后端测试对每个 `GET /api/statistics` 响应都检查契约形状与内部一致性：金额 / 百分比 / 比值格式；A、B 月份轴相同且连续；累计从 0 开始、末项 = 总计；C 各标的之和 = A 总计，且按盈亏降序、同值按标的升序；D 计入 + 未计入 = A 笔数，胜 + 负 + 平 = 计入，`excluded` 顺序与只列 > 0 的原因；直方图连续、等宽、≤ 10 组、笔数之和 = 计入；E 恒 4 项固定顺序。每次请求图 F 都与 `GET /api/option-positions` 的 `asOfDate`、`positionCount`、`frozenTotal` 核对，并检查各组相加 = 合计、周一至周日、升序。

## 验收标准结果
| # | 验收标准 | API 测试 | E2E 测试 | 备注 |
|---|---------|---------|---------|------|
| 1 | 图 A：09 +80（1）、10 −30（3）、11 +235（2）；累计 80 / 50 / 285；总计 +285（6 笔）= 盈亏汇总 | Pass | Pass | API 与 `/api/pnl-summary` 的笔数 / 合计逐项比对；E2E 进盈亏汇总页确认 +285.00 / 6 |
| 2 | 图 B：09 收 120 付 340 净 −220；10 收 345 付 0 净 +345；11 收 410 付 50 净 +360；合计净 +485 | Pass | Pass | API 另查 `tradeCount` 10（EXP / ASG 不算）、合计收 875 付 390 |
| 3 | 图 C：IXQZ +315（4 笔，期权 +80、股票 +235）、ZVNX +90、QRTL −120；= 盈亏汇总按标的 | Pass | Pass | API 按标的比对 count / pnl / option / stock；E2E 0 笔的拆分显示 `—` |
| 4 | 图 D：计入 4、未计入 2（指派转入股票）；胜率 75.0%；均盈 +135；均亏 −120；盈亏比 1.13；最大 +235 / −120；直方图组宽 50 的 8 组 | Pass | Pass | E2E 区间文字"[−150, −100)"等 |
| 5 | 图 E：平仓 3 张（2 笔）50.0%、作废 1 张 16.7%、指派 2 张 33.3%、行权 0 张 0.0%；合计 6 张 | Pass | Pass | 合计 5 笔 |
| 6 | 图 F：12-14~12-20 2 个 / 2 张 / 4,500；01-11~01-17 1 个 / 2 张 / 5,000；合计 9,500 = 持仓页；切换范围不变 | Pass | Pass | 顶层张数为 4（契约示例原写 5，backend-dev 已更正）；API 4 种范围请求后 F 完全相同；E2E 切换范围时 F 不重新请求、持仓页冻结合计 9,500.00 |
| 7 | 时间范围：自定义 10 月；默认近 12 个月 12 根柱（2025-12 ~ 2026-08 为 0）、今年 11 根；开始晚于结束报错不查询 | Pass | Pass | API 另测各种 400（见边界）；E2E 地址栏参数、刷新保留、后退恢复；开始晚于结束时字段下文字、A–E 处提示、0 个请求，F 照常 |
| 8 | 账户独立；B 只有 2026-11 +500（1 笔）、F 无持仓；全部账户显示"统计需要选择一个账户"+ 账户按钮 | Pass | Pass | API：加入 B 前后 A 的响应完全相同；`ALL` / `all` → 400 `ALL_ACCOUNTS_NOT_SUPPORTED`；E2E：全部账户下不发两个统计请求，点乙按钮后切换并显示乙的统计 |
| 9 | 删除 T5 作废后不刷新：A 10 月 −120（2 笔），累计 80 / −40 / 195；D 计入 3、66.7%、均盈 +157.50；E 作废 0；F 已过期组 1 / 1 / 3,000，合计 12,500 | Pass | Pass | API 另查盈亏比 1.31、C 不再有 ZVNX、B 不变、F 顶层 5 张；重新作废后恢复场景 S 数字。E2E 在交易列表删除后回到统计页，确认页面未重新加载 |
| 10 | 新账户只有入金：A–E "所选范围内没有记录"，D 计入 0、胜率 / 平均 `—`；F "当前没有期权持仓"；不报错 | Pass | Pass | API：12 个 0 月份、D 全 null、E percent null；`range=ALL` 时 `startDate` null、months []；E2E 无页面异常 |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| 深夜平仓 10-31 23:30（UTC 11-01）归 10 月；净权利金同样归 10 月；单日 10-31 / 11-01 自定义范围 | Pass | API |
| 一笔平仓覆盖 2 个开仓批次 → 1 笔，E 3 张 / 1 笔 | Pass | API |
| 多头期权作废 → −45.00 亏损、胜率 0.0、均盈 / 盈亏比 null、组宽 10 [−50, −40)、E 作废 | Pass | API |
| 行权：EXR 行 0.00 进 A 笔数、未计入原因 `EXERCISE`、E 行权 1 张 100.0、B 不含 EXR | Pass | API |
| 持平（修改 T2 使已实现 0.00）：计入分母（胜率 50.0）、落在 [0, 50) | Pass | API |
| 同盈亏按标的字母序；组宽 100 需 11 组 → 200（6 组） | Pass | API |
| 图 F：今天到期在本周组；本周早些天已过期在已过期组；只有多头 call 的周冻结 0.00；周六到期（JDBC 模拟 FEAT-009 前的数据）按该周 | Pass | API；已过期未处理不进图 E |
| 自定义范围两端包含（10-16 当天的 EXP + ASG）、可晚于今天（11-20 ~ 12-31） | Pass | API |
| 参数错误：`range` 非法 / 小写 → BAD_REQUEST；日期格式错 / 不存在 → BAD_REQUEST（先于 VALIDATION_ERROR）；自定义缺日期；预设范围带非空日期 → VALIDATION_ERROR；空日期参数忽略 | Pass | API |
| 账户错误：缺 → ACCOUNT_REQUIRED；`abc` → BAD_REQUEST；`99` → 404 ACCOUNT_NOT_FOUND（两个接口） | Pass | API |
| 只读：重复请求结果相同，现金 / 交易记录不变 | Pass | API |
| 后端报错：`/api/statistics` 500 → A–E 一起显示错误 + 重试，F 正常；重试恢复；`expiration-weeks` 500 → 只有 F 出错，重试恢复 | Pass | E2E |
| 颜色：盈利绿、亏损红（A 总计、A 月份、B 净额、C 合计、D 平均） | Pass | E2E |

## 已知限制评估（frontend 提出）
到期作废 / 批量作废 / 调整到期日对话框的**错误分支**不失效统计查询（只失效持仓等）。这不违反验收 9：
- 这几个写操作失败时整笔拒绝、什么都不保存（FEAT-012 / 015 Q116 / 043），本次操作没有改变数据；所有成功的写操作都走 `refreshAfterChange`，其中已包含 `['statistics']`（已由 E2E 验收 9 与前端单元测试覆盖）。
- 只有一种情况会让图 F 暂时过期：错误原因是数据已被**别处**（如另一个浏览器标签页）改动（`POSITION_CHANGED` 等）。此时持仓表会重新加载，但统计页的图 F 要等下一次失效或重新请求才更新。这属于多标签页并发，不在验收 9（同一页面内的增删改）的范围内，记录于此，不开 bug。

## 发现的 Bug
- 无。
- 契约笔误（图 F 顶层 `contracts` 示例 5 / 6 应为 4 / 5）已由 backend-dev 在 `docs/api/FEAT-031.md` 更正，测试按更正后的值断言。

## 疑问 / 需求不清楚的地方
- 无。

## 运行结果
- `gradlew.bat test --tests com.optionmgr.systemtest.Feat031StatisticsSystemTest`：27 个全部通过
- `gradlew.bat build`：BUILD SUCCESSFUL，1729 个测试全部通过（0 跳过）
- 前端 `npm run lint && npm run typecheck && npm test`：通过，57 个文件 838 个测试
- E2E feat-031：9 passed（1 个 worker，端口 18080 / 15173）
- E2E 受影响的 spec：feat-008、feat-012、feat-035，32 passed（3 个 worker，端口 18080+ / 15173+）
  - 选择依据（`git diff` 看前端对已有代码的改动：`App.tsx` 新增导航项与路由、`tradeFormSupport.ts` 的 `refreshAfterChange` 新增 `['statistics']`，复用未修改的 `AllAccountsPlaceholder`；再 grep `e2e/tests`）：
    - feat-008：断言导航 `.ant-menu-item-selected` 为"盈亏汇总"（新导航项紧随其后），用 `nav-pnl-summary`，并验证写操作后无需刷新（`refreshAfterChange`）
    - feat-012：在交易列表删除作废（`trade-delete-modal`）后不刷新即更新（与本需求验收 9 同一路径、同一 `refreshAfterChange`）
    - feat-035：`all-accounts-placeholder` / `-message` / `-account-<id>` 与 `account-switcher` / `account-option-all`（本需求复用）
  - 其它 `.ant-menu-item-selected` 断言（feat-002、003、006）只检查各自页面的选中项，不受新增菜单项影响，留给里程碑全量 E2E。
