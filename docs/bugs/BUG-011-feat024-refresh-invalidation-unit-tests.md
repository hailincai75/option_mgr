# BUG-011: FEAT-024 新增展期链查询的失效后，两个前端单元测试未更新而失败

- **Status:** Closed
- **Severity:** Minor
- **Layer:** frontend
- **Related:** FEAT-024（同类问题：BUG-009）

## 复现步骤
1. `cd frontend && npm test`
2. 或只跑：`npx vitest run src/components/quote/marketDataRefresh.test.ts src/components/trade/tradeFormSupport.test.ts`

## 期望结果
全部前端单元测试通过（需求验证时要求前端全量 `npm test` 通过）。

## 实际结果
70 个文件、969 个测试中 2 个失败，都是期望列表少了 `['option-rolls']`：

```
FAIL  src/components/quote/marketDataRefresh.test.ts > refreshQuotes > invalidates positions, …
AssertionError: expected [ [ 'option-positions' ], …(8) ] to deeply equal [ [ 'option-positions' ], …(7) ]
+   [ "option-rolls" ],

FAIL  src/components/trade/tradeFormSupport.test.ts > refreshAfterChange > invalidates cash, trades, …
AssertionError: expected [ [ 'cash' ], …(15) ] to deeply equal [ [ 'cash' ], …(14) ]
+   [ "option-rolls" ],
```

## 分析
功能是对的：需求和契约"哪些 GET 会变"都要求交易写操作、行情刷新后重新查询展期链。`refreshQuotes` 和 `refreshAfterChange` 因此各加了 `optionRollQueryKeys.all`，E2E `feat-024` 也验证了页面会随之更新。问题只在于这两个单元测试精确列出失效的查询，没有同步更新。

QA 不能改 dev 的单元测试，请 frontend-dev：
- 在两个期望列表末尾加 `['option-rolls']`；
- 测试名补上"展期链"和 FEAT-024。

功能代码不需要改。

## Root Cause & Fix（frontend-dev，2026-12-27）
- 原因：FEAT-024 在 `refreshQuotes`、`refreshAfterChange` 各加了 `['option-rolls']` 的失效，但没有同步更新精确列出失效查询的两个单元测试；开发时只跑了新建的测试文件，所以漏掉。
- 修复：只改测试。`marketDataRefresh.test.ts`、`tradeFormSupport.test.ts` 的期望列表末尾加 `['option-rolls']`，测试名补"展期链"和 FEAT-024；仍是精确断言，功能代码不变。
- 验证：这两个文件 2 个用例通过，`npm run lint`、`npm run typecheck` 通过。

## QA 复测（2026-12-27）
- 两个测试文件的改动只有期望列表各加一行 `['option-rolls']` 和测试名，断言没有放宽。
- `npm run lint`、`npm run typecheck` 通过；`npm test` 70 个文件 / 969 个测试全部通过。关闭。
