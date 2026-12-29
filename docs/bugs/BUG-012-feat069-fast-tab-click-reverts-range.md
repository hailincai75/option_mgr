# BUG-012: 盈亏分析页：选完范围马上点 tab，范围变回原来的

- **Status:** Closed
- **Severity:** Minor
- **Layer:** frontend
- **Related:** FEAT-069（规则 3"切换 tab 不改变范围"）

## 复现步骤
1. 打开 `/pnl-analysis?tab=overview&range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28`，等数字出现。
2. 点"全部"，紧接着点"已实现"。

同样的问题还有两种点法：
- 先点"已实现"，紧接着点"全部"；
- 先点菜单"盈亏分析"（应回到"全部"），紧接着点"已实现"。

自动复现：`e2e/tests/feat-069-pnl-analysis.spec.ts` 的"规则 3 / BUG-012"（页面没画完时连点两次，三种点法每次都失败）。

## 期望结果
两次点击都生效：停在"已实现"，范围是"全部时间"，场景 G 测试甲显示"共 2 笔，已实现盈亏合计 +18.40"。

## 实际结果
后一次点击撤销前一次，没有任何提示：
- 点法 1 和菜单点法：范围变回 2026-12-10 ~ 2026-12-28，显示"共 1 笔，已实现盈亏合计 −80.30"。
- 先 tab 后范围：tab 变回"总览"。

页头显示的范围和数字是一致的，数字没有算错，但不是用户刚选的范围。

点击间隔的影响（范围 → tab，每格 6 次，开发模式）：

| 两次点击间隔 | 正常速度 | CPU 慢 4 倍 |
|---|---|---|
| 0 ms | 6 次出错 | 6 次出错 |
| 25 ms | 4 次出错 | 6 次出错 |
| 50 ~ 200 ms | 0 | 每个间隔都是 6 次出错 |
| 300 ms | 0 | 5 次出错 |
| 500 ms | 0 | 0 |

电脑空闲时手动很难碰到；页面慢时 300 ms 内的点击会碰到。两个 worker 同时跑 E2E 时，feat-063 AC4（trace 中两次点击相隔 54 ms）和 feat-067 AC7 因此各失败一次，单独重跑通过。

## 分析（供参考，未改代码验证）
`PnlAnalysisPage.tsx` 的 `withTab(searchParams, key)`、`withRange(searchParams, …)`、`withBreakdownOpen(searchParams, …)` 都用本次渲染时的 `searchParams`。React Router 7 用 `startTransition` 更新地址，新页面画完之前，处理函数里还是旧的参数，于是把旧的范围或 tab 写回地址栏。

修复时注意：`setSearchParams` 的函数形式可能拿到同样的旧值，请先确认。展开 / 收起拆分用同一写法，请一并检查。

## Root Cause & Fix（frontend-dev，2026-12-29）
- **原因**：分析正确。react-router 7.18.5 的 `BrowserRouter` / `MemoryRouter` 在 `startTransition` 里更新地址，画完之前 `searchParams` 是旧值。`setSearchParams` 的函数形式传入的也是渲染时的 `searchParams`（`useSearchParams` 源码里是 `nextInit(new URLSearchParams(searchParams))`），改用它没有用。
- **另一个原因**：很快点回还高亮着的旧 tab 或旧范围时，antd 认为没有变化，不触发 `onChange`，这次点击被忽略。
- **修复**：
  - 新增 `frontend/src/components/analysis/useUpdateSearch.ts`：从路由历史对象的 `location` 读最新地址再改。它在点击时就更新，两种 Router 都有。如果正在去别的页面，则用本页渲染时的参数。
  - `PnlAnalysisPage.tsx`：范围、tab、拆分都改用它；tab 改用 `onTabClick`；与最新地址相同则不增加历史记录。
  - `AnalysisRange.tsx`：点还高亮着的范围也会处理。
- **测试**：`PnlAnalysisPage.test.tsx` 新增 8 个（7 种连点组合、历史记录和后退），其中 7 个在旧代码上失败，修复后全部通过。
- **依赖**：历史对象通过 `UNSAFE_NavigationContext` 取得，react-router 没有公开的取法；升级后若失效，上述测试会失败。
- **没有处理**：点一个范围后马上点"自定义"，日期表单可能不打开，再点一次即可；范围和 tab 不会变回旧值。
- **顺带修了一个不稳定的测试问题**：测试文件共用模块（`isolate: false`），各文件的图表 mock 不同，`Performance.test.tsx` 会因执行顺序失败（与本 bug 无关）。现在共用 `src/test/plotsMock.tsx`。

## QA 复测（2026-12-29）
- 回归用例"规则 3 / BUG-012"没有修改，重复 5 次全部通过（修复前三种点法每次都失败）。
- CPU 慢 4 倍，三种点法、间隔 0 / 50 / 150 / 300 ms，共 12 种组合全部正确（新增用例）。
- feat-063、feat-067 没有修改，全部通过。前端 lint、typecheck 通过，`npm test` 74 个文件 / 1019 个测试通过。
- 点范围后马上点"自定义"：范围和数字是刚选的范围，再点一次打开日期表单（新增用例）。不影响数据，不另开 bug。关闭。
