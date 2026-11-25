# FEAT-031: 统计图表（第一批）

- **Status:** Verified
- **Priority:** P2
- **Depends on:** FEAT-008（盈亏汇总，归属规则）、FEAT-006 / 040（已平仓记录含股票）、FEAT-012 / 013 / 041 / 014（作废、指派、行权）、FEAT-003 / 010（持仓、到期）、FEAT-033 / 035（账户切换、全部账户），都已 Verified
- **Scope:**
  - [x] Backend: Done
  - [x] Frontend: Done

## 背景 / 用户故事
原 FEAT-031"交易统计分析"在未排期（Q236），用户 2026-11-24 决定从它开始做统计图表。按策略类型的统计依赖已暂缓的 FEAT-025，不在本批。

作为一个期权交易者，我想在一个"统计"页按**当前选中的账户**看到每月盈亏、权利金收入、各标的盈亏、胜率和结束方式、未来到期的分布，以便复盘和控制到期集中度。

## 已定的口径（只引用）
- Q6：每笔交易只记含手续费的净额，系统里没有单独的手续费。
- Q21 / Q255：期权整笔平掉批次；已实现盈亏以每条已平仓记录为单位（FEAT-006）。
- Q8 / Q111：指派、行权的期权行已实现 0.00，权利金转入股票成本 / 卖出实收。
- Q63：作废记在到期日美东 16:00；Q76：指派记在所填日期美东 16:00。
- Q64 / Q97 / Q100 / Q114：作废、指派、行权在已平仓页的行数。
- Q72 / Q91：股票已实现盈亏与期权合并统计。
- Q26：入金、出金、利息不计入已实现盈亏。
- Q28 / Q35：冻结现金口径与持仓页冻结合计。

## 规则
1. **账户**：所有数字只来自当前选中的单个账户。全部账户模式怎么处理见 Q272。
2. **时间范围**：页面顶部一个范围，作用于图 A–E；图 F 是当前快照，不受范围影响。可选项和默认值见 Q273；自定义为美东日期、两端包含，开始晚于结束报错（同 FEAT-008）。
3. **已实现记录** = 已平仓页（FEAT-006 / 040）在相同范围内的全部行，按平仓（或作废 / 指派 / 行权）时间的美东日期、美东自然月归属（FEAT-008 归属规则，Q279）。
4. **图 A 每月已实现盈亏**：范围内每个美东月一根柱（该月规则 3 记录之和，带笔数），叠加累计折线。空月份和累计起点见 Q274。各月之和 = 盈亏汇总页（FEAT-008）同范围总计。
5. **图 B 每月净权利金**：口径见 Q280；按交易成交时间的美东月归属（Q279）；与图 A 同一月份轴。
6. **图 C 按标的已实现盈亏排行**：横向条形图，范围内每个有已实现记录的标的一条（期权 + 股票合计，Q91），按盈亏从高到低，相同按标的字母序；提示框显示期权 / 股票拆分和笔数。各标的数字 = 盈亏汇总页按标的同范围的值。
7. **图 D 胜负统计**：数字卡片 + 每笔已实现盈亏的分布直方图。计入哪些记录见 Q275 / Q276，卡片内容与取整见 Q277，直方图分组见 Q278。
8. **图 E 期权结束方式分布**：范围内结束的期权按 平仓（BTC / STC）/ 到期作废 / 被指派 / 行权 四类统计（多头空头合并），按结束事件时间归属；计数单位见 Q281。
9. **图 F 当前持仓按到期周分布**：当前全部期权持仓（含已过期未处理）按到期日所在周分组，显示持仓数、张数和资金；周的定义见 Q282，资金口径见 Q283。资金合计 = 持仓页（FEAT-003）冻结合计（Q283）。
10. 所有数字由后端计算并给出合计；前端只画图和显示，不相加、不换算。

## 需要的数据和操作（给 backend）
- 一个（或几个，由 backend 决定）只读查询，输入：账户、时间范围；输出：
  - 实际生效的范围起止（美东日期）和美东今天；
  - 图 A：每月 { 月份、笔数、已实现、累计 }，以及总计；
  - 图 B：每月 { 月份、收到、付出、净额 }，以及合计；
  - 图 C：每标的 { 标的、笔数、期权、股票、合计 }；
  - 图 D：卡片各数字、未计入的笔数及原因、直方图每组 { 下限、上限、笔数 }；
  - 图 E：每类 { 类型、张数、笔数、占比 }；
  - 图 F：每周 { 周起止、持仓数、张数、资金 }、"已过期未处理"一组、合计。
- 数据都来自现有记录，不改数据库表、不存统计结果；交易、平仓、到期处理、修改 / 删除后重新查询即得新值。
- 日期参数错误与 FEAT-008 相同（格式错 / 不存在的日期、开始晚于结束）。

## 页面与交互（给 frontend）
- 新增"统计"页，导航在"盈亏汇总"之后。
- 顶部：范围选择（Q273 的选项；自定义时两个美东日期输入），写入地址栏，可收藏、刷新保留、后退恢复；显示"截至 YYYY-MM-DD（美东）· 账户 <名称>"。
- 图 A、B 并排或上下（同一月份轴）；图 C；图 D 的卡片一行 + 直方图；图 E 环形图（图例带张数和占比）；图 F 柱状图（柱高 = 资金，提示框显示持仓数、张数）。
- 每个图有标题、一行口径说明（如"已实现盈亏只来自平仓，已含手续费"）；金额用统一格式化 util，盈利绿、亏损红。
- 每个图各自显示加载中 / 错误 + 重试 / 空状态（"所选范围内没有记录"，图 F 为"当前没有期权持仓"）；一个图出错不影响其它图。
- 图表库见 Q284。
- 在任何页面新增、修改、删除交易或到期处理后，回到统计页无需手动刷新。

## 验收标准
**场景 S**（账户 A，入金 50,000.00 于 2026-08-03；标的均为虚构；后端测试时钟 2026-11-24 10:00 美东）：

| # | 操作 | 合约 | 张数 | 净额 | 时间（美东） |
|---|------|------|------|------|------|
| T1 | STO | IXQZ 2026-09-18 20 P | 1 | 120.00 | 2026-09-02 10:00 |
| T2 | BTC | 同 T1 | 1 | 40.00 | 2026-09-10 10:00 |
| T3 | BTO | QRTL 2026-10-16 50 C | 2 | 300.00 | 2026-09-15 10:00 |
| T4 | STC | 同 T3 | 2 | 180.00 | 2026-10-05 10:00 |
| T5 | STO | ZVNX 2026-10-16 30 P | 1 | 90.00 | 2026-10-01 10:00，到期作废 |
| T6 | STO | IXQZ 2026-10-16 18 P | 1 | 75.00 | 2026-10-02 10:00，10-16 被指派（指派费 0.00） |
| T7 | STO | IXQZ 2026-11-20 19 C | 1 | 60.00 | 2026-11-03 10:00，11-20 被指派 |
| T8 | STO | QRTL 2026-12-18 45 P | 1 | 150.00 | 2026-11-10 10:00 |
| T9 | STO | ZVNX 2027-01-15 25 P | 2 | 200.00 | 2026-11-12 10:00 |
| T10 | BTO | IXQZ 2026-12-18 22 C | 1 | 50.00 | 2026-11-13 10:00 |

已平仓页 6 行：T2 +80.00、T4 −120.00、T5 作废 +90.00、T6 指派 0.00、T7 指派 0.00、T7 指派卖出股票 +235.00，合计 +285.00。下面 1–6 都选"全部"范围（口径按已定的 Q272–Q284）。

1. **图 A** Then 2026-09 +80.00（1 笔）、2026-10 −30.00（3 笔）、2026-11 +235.00（2 笔）；累计 +80.00、+50.00、+285.00；总计 +285.00（6 笔）= 盈亏汇总页全部时间合计。
2. **图 B** Then 2026-09 收到 120.00、付出 340.00、净 −220.00；2026-10 收到 345.00、付出 0.00、净 +345.00；2026-11 收到 410.00、付出 50.00、净 +360.00；合计净 +485.00。
3. **图 C** Then 从上到下 IXQZ +315.00（4 笔，期权 +80.00、股票 +235.00）、ZVNX +90.00、QRTL −120.00；与盈亏汇总页按标的一致。
4. **图 D** Then 计入 4 笔、未计入 2 笔（指派转入股票）；胜率 75.0%；平均盈利 +135.00；平均亏损 −120.00；盈亏比 1.13；最大盈利 +235.00；最大亏损 −120.00。直方图组宽 50：[−150, −100) 1 笔、[50, 100) 2 笔、[200, 250) 1 笔，其余 5 组 0 笔。
5. **图 E** Then 平仓 3 张（2 笔）50.0%、到期作废 1 张 16.7%、被指派 2 张 33.3%、行权 0 张 0.0%；合计 6 张。
6. **图 F**（今天 2026-11-24）Then 2026-12-14 ~ 12-20 周：2 个持仓、2 张、冻结 4,500.00；2027-01-11 ~ 01-17 周：1 个持仓、2 张、冻结 5,000.00；合计 9,500.00 = 持仓页冻结合计。切换范围后图 F 不变。E2E 的 T8–T10 到期日用相对运行当天的日期。
7. **时间范围**
   - 自定义 2026-10-01 ~ 2026-10-31 → 图 A 只有 2026-10 −30.00（3 笔），累计 −30.00；图 B 净 +345.00；图 C ZVNX +90.00、IXQZ 0.00、QRTL −120.00；图 D 计入 2 笔、胜率 50.0%、盈亏比 0.75；图 E 平仓 2 张、作废 1 张、指派 1 张。
   - 默认"近 12 个月"（后端时钟 2026-11-24）→ 范围 2025-12-01 ~ 2026-11-24，图 A 12 根柱，2025-12 ~ 2026-08 为 0.00，累计终值 +285.00。"今年" → 2026-01-01 起 11 根柱。
   - 开始 2026-11-07、结束 2026-11-06 → 日期字段下"开始日期不能晚于结束日期"，不查询。
8. **账户独立**
   **Given** 场景 S，另有账户 B：入金 10,000.00，STO 1 张 IXQZ 2026-11-20 15 P 净额 500.00（2026-11-02 10:00），11-20 作废 **When** 账户 A 打开统计页 **Then** 1–6 的数字都不变；切换到账户 B → 图 A 只有 2026-11 +500.00（1 笔），图 F "当前没有期权持仓"。**When** 切换到"全部账户" **Then** 显示"统计需要选择一个账户"和每个账户一个按钮，点击后切换并显示该账户统计（Q272）。
9. **修改后自动刷新**
   **Given** 已打开过统计页（全部范围）**When** 在交易列表删除 T5 的到期作废 **Then** 不手动刷新：图 A 2026-10 −120.00（2 笔），累计 +80.00、−40.00、+195.00；图 D 计入 3 笔、胜率 66.7%、平均盈利 +157.50；图 E 作废 0 张；图 F 多出"已过期未处理"一组：1 个持仓、1 张、冻结 3,000.00，合计 12,500.00。
10. **空状态**
    **Given** 新账户只有入金 **When** 打开统计页 **Then** 图 A–E 显示"所选范围内没有记录"，图 D 卡片计入 0 笔、胜率 `—`、平均盈利 / 亏损 `—`；图 F "当前没有期权持仓"；页面不报错。

## 边界情况
- 深夜平仓跨月（美东 10-31 23:30 = UTC 11-01）：归 10 月（规则 3）。
- 同一笔平仓覆盖多个开仓批次：仍是已平仓页的一行，按一笔统计（Q275 A）。
- 指派 / 行权当月：期权行 0.00 进图 A 笔数，但不进图 D 胜负（Q276）；股票卖出行带权利金进图 A、C、D。
- 多头期权作废：已实现 = −开仓净额，进图 D 亏损、图 E 作废。
- 净额相同的平仓（已实现 0.00，非指派 / 行权）：计入图 D，算持平（Q275）。
- 已过期未处理持仓：不进图 E（尚未结束），在图 F 单独一组。
- 周末 / 假日到期（FEAT-043 调整前）：按记录的到期日所在周。
- 拆股：本系统尚未支持（FEAT-028），不处理。
- 补录、修改、删除、调整到期日后数字随之变化（验收 9）。

## Out of Scope
- 按策略类型的统计（依赖暂缓的 FEAT-025）、按 wheel 周期统计（FEAT-026）
- 全部账户合并统计（Q272）
- 未实现盈亏、Greeks、权益曲线（需要历史行情 / 每日快照）
- 年化收益率、占用资金收益率、按周 / 按日汇总
- 点击图形跳转到已平仓 / 持仓页（以后可另立）
- 导出图表或数据（FEAT-029）
- 首页加统计卡片

## Open Questions
已定：Q272–Q284 全部按建议（用户 2026-11-24，全文见 [decisions.md](../decisions.md)）。没有待定问题。
- Q272：只支持单账户，全部账户模式显示"统计需要选择一个账户" + 账户按钮。
- Q273：今年 / 近 12 个月 / 全部 / 自定义，默认近 12 个月。
- Q274：范围内每个月都显示，累计从范围起点 0 开始。
- Q275：一笔 = 已平仓页一行；0.00 为持平，计入分母。
- Q276：指派 / 行权的期权行不计入胜负，显示"未计入 N 笔"。
- Q277：卡片内容与取整（胜率 1 位小数、盈亏比 2 位小数，无数据 `—`）。
- Q278：直方图组宽 10 / 20 / 50 / 100…取使组数 ≤ 10 的最小值，左闭右开。
- Q279：已实现按事件时间美东月，净权利金按成交时间美东月。
- Q280：净权利金 = 期权四个方向含手续费净额（STO / STC 收、BTO / BTC 付）。
- Q281：结束方式按张数，提示框显示笔数。
- Q282：到期周为美东周一至周日，已过期未处理单独一组排最前。
- Q283：图 F 资金 = 冻结现金。
- Q284：图表库 @ant-design/plots。

## Implementation Notes

### Backend
- **新增文件**（包 `com.optionmgr.statistics`，无迁移、无新表、无新错误码）：
  - `domain/StatisticsRange.java`、`domain/RealizedStatistics.java`、`domain/PremiumStatistics.java`、`domain/ExpirationWeeks.java`（纯 Java）
  - `service/StatisticsService.java`
  - `web/StatisticsController.java`、`web/StatisticsQuery.java`
  - 测试：`statistics/domain/StatisticsDomainTest.java`（12 个）、`statistics/web/StatisticsControllerTest.java`（8 个，场景 S 验收 1–10）
- **口径复用（不另写盈亏算法）**：已实现记录直接取 `ClosedTradeService.all`（= 已平仓页同范围的行），月度合计与按标的由 `PnlSummary.of` 计算（= 盈亏汇总页同一段代码）；图 F 取 `OptionPositionService.currentPositions`（= 持仓页的持仓、`frozenCash`、`asOfDate`）。测试里交叉核对了 `/api/pnl-summary` 与 `/api/option-positions`。
- **设计决定**：`ALL` 范围不带日期读取全部记录，起点 = 最早一条已实现记录或 BTO / STO / BTC / STC 成交的美东月 1 日；若有记录晚于今天（正常不会出现），月份轴延伸到该月，保证各月之和 = 总计。图 C 的排序（盈亏高→低、同值按标的）在后端完成。胜率 / 占比 1 位、平均到分、盈亏比用已取整的平均值相除 2 位，均 HALF_UP。直方图组宽 1-2-5 序列从 10 起。
- **契约更正**：`docs/api/FEAT-031.md` 图 F 两个示例的顶层 `contracts` 由 5 / 6 改为 **4 / 5**（原为笔误，1 + 1 + 2 = 4；删除作废后 + 1 = 5）。字段和口径不变。
- **已知限制**：每次请求重放全部相关合约（个人数据量可接受）；拆股未支持（FEAT-028）。

### Frontend
- **新增页面 / 组件**：`frontend/src/pages/StatisticsPage.tsx`（路由 `/statistics`，导航"统计"在"盈亏汇总"之后，`React.lazy` 按路由懒加载，图表库只在打开本页时下载）；`frontend/src/components/statistics/`：`StatisticsCharts.tsx`（图 A–F + 每个图下方的数据表）、`ChartCard.tsx`（每个图各自的加载中 / 错误 + 重试）、`ChartErrorBoundary.tsx`（每个图一个错误边界，只替换该图的画布，数据表照常显示）、`statisticsSearch.ts`（URL ↔ 范围，校验）、`statisticsLabels.ts`（文案、周标签、直方图区间、图例文字）；`frontend/src/api/statistics.ts`（`getStatistics`、`getExpirationWeeks`、`statisticsQueryKeys`）；类型在 `api/types.ts`。
- **新依赖**：`@ant-design/plots` 2.6.8（写死版本，Q284）。统计页 chunk 约 1.49 MB（gzip 约 435 KB），懒加载，不影响其它页面首屏。
- **范围**：URL 参数与接口同名（`range`、`startDate`、`endDate`），不带 `range` = 近 12 个月；选预设立即写入地址栏（push，后退可恢复），选"自定义"先显示两个日期框（预填当前生效范围），点"查询"才写入地址栏。非法 `range`、自定义缺日期 / 格式错 / 开始晚于结束：在字段下显示与后端相同的文字、A–E 处显示提示、不发请求；后端返回的 `BAD_REQUEST` / `VALIDATION_ERROR` details 同样显示到字段下。切换范围只换 `['statistics','charts',params]` 的 key，图 F（`['statistics','expiration-weeks']`）不重新请求。
- **全部账户（Q272）**：页面本身渲染 `AllAccountsPlaceholder`（文字"统计需要选择一个账户" + 每个账户一个按钮），不发请求。
- **刷新（验收 9）**：`refreshAfterChange` 加入 `['statistics']`，交易、平仓、作废 / 批量作废、指派、行权、调整到期日、修改 / 删除、股票录入、资金变动后两个接口都重新请求。
- **显示**：所有数字是后端字符串经 `formatMoney`（盈亏正绿负红）；百分比、比值原样加 `%`，`null` 显示 `—`；图 B 的 `paid` 仅在画图时取反向；画柱高时把字符串转成数字（只用于画图）。因图表画在 canvas 上，每个图下方都有一张数据表（E2E 读数用）。
- **data-testid**（`<k>` 为行键）：
  - 导航 / 页面：`nav-statistics`、`statistics-page`、`statistics-page-loading`（懒加载中）
  - 范围：`stats-range`、`stats-range-THIS_YEAR` / `-LAST_12_MONTHS` / `-ALL` / `-CUSTOM`（可点击的按钮文字）、`stats-custom-form`、`stats-start-date`、`stats-end-date`、`stats-custom-submit`、`stats-range-error`、`stats-start-date-error`、`stats-end-date-error`、`stats-invalid`
  - 页头：`stats-header`、`stats-as-of`、`stats-account-name`、`stats-effective-range`、`stats-effective-start`、`stats-effective-end`
  - 每个图卡片 `<chart>` ∈ `stats-monthly-realized`、`stats-monthly-premium`、`stats-by-symbol`、`stats-win-loss`、`stats-endings`、`stats-expiration-weeks`：`<chart>`、`<chart>-note`、`<chart>-loading`、`<chart>-error`、`<chart>-retry`、`<chart>-empty`、`<chart>-render-error`、`<chart>-render-retry`、`<chart>-table`
  - 图 A：`stats-monthly-realized-total-line` / `-total-count` / `-total-pnl`；行 `stats-monthly-realized-row-<YYYY-MM>`，单元格 `stats-monthly-realized-month` / `-count` / `-pnl` / `-cumulative`
  - 图 B：`stats-monthly-premium-total-count` / `-total-received` / `-total-paid` / `-total-net`；行 `stats-monthly-premium-row-<YYYY-MM>`，单元格 `-month` / `-count` / `-received` / `-paid` / `-net`
  - 图 C：行 `stats-by-symbol-row-<SYMBOL>`，单元格 `stats-by-symbol-symbol` / `-count` / `-option` / `-stock` / `-pnl`（某类 0 笔为 `—`）
  - 图 D：`stats-win-loss-cards`、`-included`、`-wins`、`-losses`、`-breakevens`、`-win-rate`、`-average-win`、`-average-loss`、`-ratio`、`-largest-win`、`-largest-loss`、`-excluded`（如"未计入 2 笔（指派转入股票）"，0 笔时不显示）；直方图 `stats-histogram-bin-width`、`stats-histogram-table`、行 `stats-histogram-row-<lower>`（如 `stats-histogram-row--150`），单元格 `stats-histogram-range`（"[−150, −100)"）/ `stats-histogram-count`
  - 图 E：行 `stats-endings-row-<CLOSE|EXPIRE|ASSIGN|EXERCISE>`，单元格 `stats-endings-type` / `-contracts` / `-count` / `-percent`；`stats-endings-total-row`、`-total-contracts`、`-total-count`
  - 图 F：行 `stats-week-row-expired`（已过期未处理，排最前）/ `stats-week-row-<weekStart>`，单元格 `stats-week-label`（"12-14 ~ 12-20"）/ `stats-week-positions` / `stats-week-contracts` / `stats-week-frozen`；`stats-expiration-weeks-total-row`、`-total-positions`、`-total-contracts`、`-total-frozen`
  - 全部账户：`all-accounts-placeholder`、`all-accounts-placeholder-message`、`all-accounts-placeholder-account-<id>`
- **测试**：`pages/Statistics.test.tsx`（13 个，图表库 mock）、`components/statistics/statisticsSearch.test.ts`、`statisticsLabels.test.ts`、`components/trade/tradeFormSupport.test.ts`（加 `['statistics']`）。
- **已知限制**：图表本身（canvas）不在单元测试里渲染，只用 mock 验证；画图细节靠手工查看（已用 mock 后端在浏览器里看过 A–F）。图 D 若所有记录都未计入（只有指派 / 行权期权行），直方图显示"没有计入胜负的记录"。
