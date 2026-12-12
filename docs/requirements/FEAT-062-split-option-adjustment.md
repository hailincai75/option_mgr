# FEAT-062: 拆股 / 合股时的期权处理

- **Status:** Verified
- **Priority:** P0（用户的合股标的上有一张未平的 covered call）
- **Depends on:** FEAT-028（拆股 / 合股）、FEAT-001 / 004 / 051（开平仓、选批次）、FEAT-012（到期作废）、FEAT-016 / 017 / 018（行情、手动 mark、未实现、Greeks）、FEAT-038 / 039（空头 call、覆盖检查）、FEAT-005（审计）
- **Scope:**
  - [x] Backend: Done
  - [x] Frontend: Done
  - MCP: 在 FEAT-060 中加参数和工具

## 背景 / 用户故事
用户的股票 8 并 1 合股时，该标的上有一张卖出的 call（由 100 股覆盖）。券商移除旧合约，另给调整后合约：代码为原代码加 1（虚构为 ZEXA1），行权价、到期日、张数不变，每张交割 12 股加约 0.5 股的现金（与 OCC 调整备忘一致）。券商显示的新合约价格 0 和市值是没有行情时的占位数字。用户 2026-12-08 要求：权利金结转不清零（否则以后买回的盈亏会错）、交割物包括现金、估值按交割物算、被指派 / 行权先不支持（这张深度价外，到期作废即可）。

作为期权交易者，我想记录拆股 / 合股时系统按券商的方式处理未平期权，让持仓、覆盖、估值和盈亏都对。本需求取代 FEAT-028 规则 9 的拒绝。

## 已定的口径（沿用）
FEAT-028 规则 1–12（拆股时点生效日 09:30）；Q21 / Q255 整笔平仓、可选批次；Q10 / Q63 到期作废；Q18 put 冻结；Q78 覆盖检查；Q333 = B、Q334 = A（用户 2026-12-08 已选）。

## 规则
（Q335–Q338 按推荐写。）

1. **范围**：拆股时点该账户该标的的每个未平期权持仓（多头或空头、call 或 put、含已过到期日未处理的）；拆股与合股相同（Q336）。
2. **新代码**（Q337）：试算列出每个受影响的持仓，用户为每个填写调整后代码（默认预填"原代码 + 1"，用户确认或修改）。1–10 位字母数字，不能等于原标的；同一账户中同代码、到期日、行权价、类型的合约已存在 → 拒绝。
3. **结转，不计盈亏**（Q333，用户已选 B）：旧持仓在拆股时点移除，记录类型"拆股移除"，已实现 0.00。每个开仓批次原样结转为调整后合约的一个批次：开仓时间、开仓净额（含手续费）、冻结、张数不变，记录类型"拆股调整开仓"。FIFO、选批次平仓（FEAT-051）、依赖开仓净额的显示照常可用。"拆股移除"不进已平仓页，不计入盈亏汇总和统计笔数。
4. **调整后合约的属性**：代码为新代码，到期日、行权价、call / put 同旧合约，multiplier 仍为 100；另有：
   - **交割标的** = 原标的：覆盖检查、按标的分组、按标的盈亏都按交割标的；
   - **每张交割股数** = multiplier × 新 ÷ 旧 向下取整（8 : 1 → 12；1 : 2 → 200）；
   - **每张交割现金**：可空；用户随时可填写或修改（≥ 0.00，2 位），写审计（空值显示"—"），只影响估值（规则 7）。
   - 调整后合约不能新开仓（同代码、同到期日、行权价、类型）；同代码的其它合约按普通合约。不能调整到期日。
5. **覆盖**：调整后空头 call 占用交割标的股数 = 每张交割股数 × 张数，之后的股票卖出、新开空头 call 按 Q78 检查。
6. **现金与冻结**（Q335）：移除和结转都不动现金；空头 put 的冻结（行权价 × multiplier × 张数）原样转到调整后合约。
7. **估值**：调整后合约不取行情。每张价值（美元）：
   - call = max(0, 交割股数 × 标的现价 + 交割现金 − 行权价 × multiplier)
   - put = max(0, 行权价 × multiplier − 交割股数 × 标的现价 − 交割现金)
   - 交割现金为空时按 0 计算，并标注"交割现金未定"；标的无报价时显示"无报价"。
   - 优先级：手动 mark（每股，× multiplier）> 交割物估值。市值、未实现盈亏用这个价值按现有口径计算。
8. **之后的操作**（Q334，用户已选 A）：调整后合约可平仓（BTC / STC）和到期作废，已实现按结转的开仓净额算；**不能被指派 / 行权**，拒绝："ZEXA1 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权"。
9. **Greeks**（Q338）：调整后合约不算，显示"—"，不计入组合 Greeks 汇总。
10. **锁定与删除**：FEAT-028 规则 10 的锁定同样适用于该标的拆股时点前的期权记录；受影响合约在拆股时点之后还有记录（平仓、作废等）时，拒绝保存拆股。删除拆股（FEAT-028 规则 12）时一并删除移除和结转、恢复旧持仓；调整后合约之后有平仓或作废 → 拒绝："请先删除 ZEXA1 2027-01-15 5C 的到期作废"。修改交割现金不影响删除。

## 需要的数据和操作（给 backend）
- FEAT-028 的试算、保存增加：受影响期权持仓（合约、方向、张数、批次及开仓净额）和每个的新代码（保存必填）；拒绝原因："请填写 ZEXA 2027-01-15 5C 调整后的代码"、"调整后代码不能与标的相同"、"ZEXA1 2027-01-15 5C 已存在"，以及规则 8、10 的提示。
- 合约增加交割标的、每张交割股数、每张交割现金（普通合约 = 自己的标的、multiplier、空）；设置 / 修改交割现金的操作（写审计）。
- 期权持仓返回估值来源（手动 mark / 交割物估值 / 无报价）和"交割现金未定"标记。
- 期权交易列表、已平仓：两种新记录类型，带关联的拆股记录。
- 迁移：已有合约补三个属性，数字不变，先按 Q60 备份。

## 页面与交互（给 frontend）
- **拆股对话框**（FEAT-028）试算下方"期权"区，每行：旧合约（"ZEXA 2027-01-15 5C 空头 1 张，开仓 13.80"）→ 新代码输入框（预填 ZEXA1）→ "结转开仓 13.80；每张交割 12 股 + 现金（未定）"（put 另显示冻结）。提示"请按券商显示的新代码填写"。
- **期权持仓**：调整后合约在交割标的下，标签"调整后（每张 12 股 + 现金）"；现价列显示估值和来源（"按交割物估值"，现金为空时加"交割现金未定"）；操作：平仓、作废、设置交割现金、手动 mark；Greeks 显示"—"。
- **期权交易列表、已平仓页**：类型"拆股移除"、"拆股调整开仓"，说明带比例和生效日。
- **审计记录页**：交割现金修改前后。

## 验收标准
**场景 P：** 时钟美东 2026-12-08 10:00，账户 2，ZEXA 为虚构标的：2026-10-01 转入 ZEXA 100 股、成本 1,000.00；11-25 10:00 STO ZEXA 2027-01-15 5C 1 张，实收 13.80（含手续费，覆盖 100 股），现金汇总记为 X。"记 8 : 1" = FEAT-028 的记 8 : 1（生效日 2026-12-07），新代码 ZEXA1。每条从 P 开始。

1. **试算** **When** 试算 8 : 1 **Then** 股票 100 → 12 股、零股 0.5000（成本 40.00）；期权区：ZEXA 5C 空头 1 张，新代码预填 ZEXA1，结转开仓净额 13.80（每张 13.80），每张交割 12 股、现金未定、覆盖 12 股；不产生记录。

2. **保存（用户案例）** **When** 记 8 : 1 **Then** ZEXA 12 股、960.00；期权持仓没有 ZEXA 5C，有 ZEXA1 2027-01-15 5C 空头 1 张，批次开仓时间 11-25 10:00、开仓净额 13.80（每张开仓净额 averageNetPerContract 13.80）；ZEXA 被覆盖 12、可用 0；交易列表有"拆股移除"（已实现 0.00）和"拆股调整开仓"；期权已实现汇总不变；现金汇总仍为 X。

3. **覆盖检查** **Given** 已记 8 : 1 **When** 卖出 ZEXA 1 股 **Then** 被拒（Q78）。**When** STO ZEXA 2027-01-15 10C 1 张（普通合约）**Then** 被拒（需要 100 股，可用 0）。

4. **按交割物估值** **Given** 已记 8 : 1 **When** ZEXA 现价 40.00 **Then** ZEXA1 5C 每张价值 0.00、市值 0.00、未实现 +13.80，标注"按交割物估值、交割现金未定"。**When** 现价 45.00 **Then** 市值 −40.00、未实现 −26.20。**When** ZEXA 无报价 **Then** 显示"无报价"。Greeks 显示"—"，组合 Greeks 汇总不含它。

5. **交割现金与手动 mark** **Given** 已记 8 : 1，ZEXA 现价 40.00 **When** 设交割现金 22.50 **Then** 市值 −2.50、未实现 +11.30，不再标"交割现金未定"，审计有"空 → 22.50"。**When** 再手动 mark 0.10 **Then** 市值 −10.00、未实现 +3.80；清除 mark 后回到 −2.50。

6. **平仓、作废、不能指派** **Given** 已记 8 : 1 **When** BTC ZEXA1 5C 1 张、实付 5.00 **Then** 已实现 +8.80，覆盖释放。**When**（另起，时钟 2027-01-15 17:30）作废 **Then** 已实现 +13.80，ZEXA 可用 12。**When**（另起）记被指派 **Then** 拒绝（规则 8）。

7. **put 与多头** **Given** 账户 4：入金 1,000.00；11-01 转入 ZEXA 16 股、160.00；11-25 10:00 STO ZEXA 2027-01-15 5P 1 张、实收 20.00（冻结 500.00）；BTO ZEXA 2027-01-15 3P 1 张、实付 8.00 **When** 记 8 : 1，新代码都为 ZEXA1 **Then** ZEXA 2 股；两个"拆股移除"已实现 0.00；ZEXA1 5P 空头开仓净额 20.00、冻结 500.00；ZEXA1 3P 多头开仓净额 8.00（付出）；总现金 1,012.00、冻结 500.00 不变。**When** ZEXA 现价 40.00 **Then** 5P 市值 −20.00、未实现 0.00；3P 市值 0.00、未实现 −8.00。

8. **拆股与新代码校验** **When** 场景 P 记 1 : 2 **Then** ZEXA 200 股，ZEXA1 5C 每张交割 200 股、覆盖 200。**When** 新代码为空 / 为 ZEXA **Then** 拒绝"请填写 ZEXA 2027-01-15 5C 调整后的代码" / "调整后代码不能与标的相同"，不产生记录。

9. **锁定与删除** **Given** 已记 8 : 1 **When** 修改或删除 11-25 的 STO **Then** 被拒（FEAT-028 R7）。**When** 删除合股 **Then** 恢复 ZEXA 100 股、ZEXA 5C 空头 1 张（开仓净额 13.80，覆盖 100），移除、结转和 ZEXA1 消失。**When** ZEXA1 已作废后删除合股 **Then** 拒绝"请先删除 ZEXA1 2027-01-15 5C 的到期作废"。

## 边界情况
- 同一标的多个期权持仓：各填新代码，可以相同（到期日 / 行权价不同不冲突）。
- 旧持仓有多个开仓批次：各自结转，FIFO 顺序不变；平仓仍整笔批次（Q21）。
- 已过到期日但未处理的期权也被结转（规则 1）；结转后要作废须先删拆股（已知限制），用户应先按券商记录到期结果。
- 调整后合约不会被第二次拆股再调整（已知限制）。
- 以同一代码开其它到期日 / 行权价的合约：按普通合约处理。
- 每张交割股数为 0（如 1000 : 1）：允许，覆盖 0 股，估值只看现金。
- 交割现金填错：可改，只影响估值，不影响已实现。

## Out of Scope
调整后合约的被指派 / 行权（Q334）；行权价调整；为调整后合约取行情；调整后合约的 Greeks（Q338）；MCP（在 FEAT-060）。

## Open Questions
无。Q333（用户选 B，权利金结转）、Q334（用户选 A）、Q335–Q338（按建议）已定（用户 2026-12-08），见 `docs/decisions.md`。

## Implementation Notes

### Backend
- **契约**：`docs/api/FEAT-062.md`。实现阶段的补充（主会话确认 2026-12-08）：拆股明细 `options[]` 加 `averageNetPerContract`；`optionAdjustments[].newSymbol` 为空 / 空白时试算和保存都是 400，试算要用默认值时整项不传；`GET /api/closed-trades` 股票行 `deliverableSymbol` 为 `null`；迁移细节按实际（见下）。
- **迁移 `V23__split_option_adjustment.sql`**：新表 `option_contract_adjustment`；`option_trade` 加 `split_trade_id`（无外键，避免与 `stock_trade` 成环）、`split_direction`、`carried_from_trade_id`、`carried_opened_at`，`action` 加宽到 12 并加 `SPLIT_REMOVE` / `SPLIT_OPEN`，相应约束；`audit_record` 对象类型加 `ADJUSTED_CONTRACT`。测试用失败迁移改名为 `V24__simulated_failure.sql`。
- **主要文件**：领域 `trade/domain/AdjustedContract`、`SplitOption`、`TradeAction`、`LotTrade.Carry`、`PositionLot`、`ContractReplay`；服务 `trade/service/SplitOptionService`、`AdjustedContractService`，修改 `OptionTradeService`、`OptionTradeEditService`、`OptionAssignmentService`、`OptionExerciseService`、`OptionExpiryService`、`ExpirationAdjustmentService`、`CoverageService`、`OptionPositionService`、`ClosedTradeService`、`stock/service/StockSplitService`、`StockSplitGuard`、`StockTradeService`、`valuation/*`（`UnrealizedValuationService.optionRow`、`ValuationSource`、`GreeksStatus.NOT_APPLICABLE`、`adjustedCount`）、`quote/service/HeldPositionsService`；接口 `trade/web/AdjustedContractController`（新）及各 DTO。
- **设计**：移除 = 一条 `SPLIT_REMOVE`（同 EXP 的零盈亏关闭），结转 = 每个旧批次一条 `SPLIT_OPEN`（重放时当 BTO / STO，带原批次与原开仓时间），因此平仓 / 作废 / FIFO / 选批次 / 冻结释放都沿用原逻辑；试算与删除时的覆盖重放在内存里模拟（`Proposal.withSplitOptions`），不写库、不消耗 id。R6 取消，改为期权记录的拆股锁定（`STOCK_SPLIT_LOCKED` 期权文案）。
- **测试**：`trade/web/SplitOptionControllerTest`（验收 1–9）、`trade/domain/AdjustedContractTest`；更新 `StockSplitControllerTest` ac6（R6 取消后的行为）、`ExerciseControllerTest` / `OptionTradeListControllerTest`（方向文案）、`MigrationV18CloseLotsTest` / `MigrationFromM1Test`（新列）。
- **已知限制**：删除拆股时不重新检查现金、不做成本修正（只恢复记录与冻结）；已过到期日但未处理的期权也会被结转（见契约「已知限制」）；调整后合约不会被之后的拆股再次调整；交割现金只影响估值。

### Frontend
- **API**：`api/adjustedContracts.ts` 的 `setDeliverableCash`（`PUT /api/adjusted-contracts/deliverable-cash`）；`types.ts` 加 `StockSplitOption`、`StockSplitOptionAdjustment`、`AdjustedContract`、`DeliverableCashRequest`、`AuditSplitOption`，持仓 / 交易 / 批次 / 已平仓的 FEAT-062 字段（均为可选，旧数据照常显示），`SPLIT_REMOVE` / `SPLIT_OPEN`、`NOT_APPLICABLE`、`ADJUSTED_CONTRACT`。
- **拆股对话框**（`StockSplitModal` + `StockSplitDetail` + `stock/splitOptions.ts`）：试算区下方"期权"区（`split-preview-options`），每行 `split-preview-option-row`（`data-contract`）：`-option-old`（"ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80"，多头显示"8.00（付出）"；carry 里为"8.00（付出，每张 8.00）"，每张取后端 `averageNetPerContract`）、新代码输入 `split-option-new-symbol`（预填 `newSymbol ?? newSymbolDefault`，提示"请按券商显示的新代码填写"）、`-option-carry`（"结转开仓净额 13.80（每张 13.80）；每张交割 12 股 + 现金（未定）；覆盖 12 股"，put 加"冻结 500.00"）。新代码存在表单外，修改它不清空试算；下次试算只带非空的项（空的由后端用默认值）。`newSymbolProblem` 显示在 `split-option-problem`（只在输入仍是试算时的代码时显示）。保存：有试算时先本地检查（空 / 格式 / 过长 / 与标的相同，文案同契约），错误在 `split-option-error`；发送上次试算的每个期权一项。**没有试算就保存时发送 `optionAdjustments: []`**，后端 `STOCK_SPLIT_OPTION_SYMBOL_REQUIRED` 等显示在 `split-error`。400 的 `optionAdjustments[i].*` 按下标放到对应行（没有试算区时并入 `split-error`）。股票交易列表展开的已保存拆股显示同一期权区（`stock-split-detail-option-*`，`-option-new` 为"→ 调整后合约"）。
- **期权持仓**（`PositionTable`）：合约下 `position-adjusted-tag`（`adjustmentLabel`，悬停显示比例与生效日）；标的价列用 `deliverableSymbol` 的行情；Mark 下 `position-valuation`（`data-valuation-source`），内含 `position-valuation-value`（"每张 0.00"，仅 `DELIVERABLE`）与 `position-valuation-label`（`valuationLabel`，为 null 不渲染）；Greeks 按后端 `label` 显示"—"；操作列 `position-deliverable-cash-set`（`adjusted` 行，全部账户模式不显示）。批次方向后加 `lot-cell-carried-from`（"（原 STO #1）"）。
- **设置交割现金**（`DeliverableCashModal` + `position/deliverableCash.ts`）：`deliverable-cash-modal` 内 `deliverable-cash-contract`、`-current`（adjustmentLabel）、`-input`（≥ 0、最多 2 位小数；留空保存 = 清空为 null）、`-submit`、`-clear`（已有值时）、`-cancel`、`-error`（`data-error-code`）。成功后 `refreshAfterChange`。
- **期权交易列表**（`TradeTable`）：动作"拆股移除"(cyan) / "拆股调整开仓"(geekblue)；`trade-cell-split` 显示比例、生效日、移到 / 结转自哪里、原开仓（调整后合约上的其它记录显示"调整后合约（原 …，合股 8 : 1）"）；拆股记录无修改 / 删除，显示 `trade-split-hint`。方向筛选加两个复选框（`trade-filter-action-split_remove` / `-split_open`），URL 非法值文案改为"方向只能是 BTO、STO、BTC、STC、EXP、ASG、EXR、SPLIT_REMOVE、SPLIT_OPEN"。
- **批次的 carriedFrom**：平仓选批次（`CloseLotPicker`，FEAT-051）、交易确认的 `covered-lot-action`、已平仓 `closed-lot-action`（另加 `closed-lot-carried-from`）的方向文字为"拆股调整开仓（原 STO #1）"；没有 carriedFrom 时不变。
- **按标的分组**（FEAT-021 `groupByUnderlying`）：期权行按 `deliverableSymbol ?? symbol` 分组。
- **审计**：对象类型筛选加"调整后合约"（`audit-filter-type-adjusted-contract`，非法值文案加上它）；对象列"调整后合约 #1"；快照字段 合约 / 交割标的 / 每张交割股数 / 每张交割现金；拆股 DELETE 的 `before.options` 显示为"期权调整"一行。
- **测试**：`pages/SplitOptionAdjustment.test.tsx`、`components/stock/splitOptions.test.ts`、`components/position/deliverableCash.test.ts`，并改了 `StockSplit.test.tsx`（请求体加 `optionAdjustments: []`）、`groupByUnderlying.test.ts`、`tradeListFilters.test.ts`、`TradeListPage.test.tsx`、`auditSearch.test.ts`（文案）。
- **已知限制**：拆股对话框的期权区只在试算后出现（受影响的期权只能由试算得到）；试算后又改了日期 / 比例，保存仍按上次试算的期权列表发送。调整后合约行没有 `hasAuditLog`，持仓行不提供交割现金修改历史的跳转（审计页按对象类型筛选可查）。
