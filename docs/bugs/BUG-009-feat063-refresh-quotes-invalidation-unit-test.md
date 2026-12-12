# BUG-009: FEAT-063 行情刷新后也让盈亏汇总重新查询，marketDataRefresh 单元测试未更新而失败

- **Status:** Closed
- **Severity:** Minor
- **Layer:** frontend
- **Related:** FEAT-063（回归：FEAT-016 / 017 / 019 / 023 的 `refreshQuotes` 单元测试）

## 复现步骤
1. `cd frontend && npm test`（或 `npx vitest run src/components/quote/marketDataRefresh.test.ts`）

## 期望结果
全部前端单元测试通过（需求验证时要求前端全量 `npm test` 通过）。

## 实际结果
Vitest 66 个文件、930 个测试中 1 个失败：

```
FAIL  src/components/quote/marketDataRefresh.test.ts > refreshQuotes > invalidates positions, their totals, the Greeks summary, the 按标的 summaries and the market data status (FEAT-016, FEAT-017, FEAT-019, FEAT-023)
AssertionError: expected [ [ 'option-positions' ], …(6) ] to deeply equal [ [ 'option-positions' ], …(5) ]
+   [
+     "pnl-summary",
+   ],
❯ src/components/quote/marketDataRefresh.test.ts:9:66
```

该测试精确列出 `refreshQuotes` 让哪些查询失效。FEAT-063 在 `src/components/quote/marketDataRefresh.ts` 里新增了 `pnlSummaryQueryKeys.all`（`['pnl-summary']`），所以列表多出一项。

功能本身正确：需求规则 7 和契约"刷新"一节都要求行情刷新、设置 / 清除 mark 后重新查询盈亏汇总。E2E `feat-063` AC5 / AC6 验证了页面会随之更新。问题只在于 dev 的单元测试没有随 FEAT-063 更新。QA 不能改 dev 的单元测试，请 frontend-dev 更新该断言：
- 把 `['pnl-summary']` 加进期望列表；
- 测试名补上 FEAT-063。

## 原因与修复（frontend-dev）
- 原因：FEAT-063 在 `refreshQuotes`（`components/quote/marketDataRefresh.ts`）里加了 `pnlSummaryQueryKeys.all` 的失效，但该函数的单元测试仍按旧的 6 项精确比对，没有同步更新。
- 修复：`frontend/src/components/quote/marketDataRefresh.test.ts` 期望列表末尾加 `['pnl-summary']`，测试名补上"盈亏汇总"和 FEAT-063。设置 / 清除手动 mark、现价都调用同一个 `refreshQuotes`，没有另外的精确失效断言（`tradeFormSupport.test.ts` 测的是 `refreshAfterChange`，不受影响）。功能代码未改。
- 验证：`npx vitest run src/components/quote/marketDataRefresh.test.ts` 通过；lint、typecheck 通过。

## QA 复测（2026-12-11）
- `npm run lint`、`npm run typecheck` 通过；`npm test` 66 个文件 / 930 个测试全部通过。关闭。
