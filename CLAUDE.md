# Option Manager — 项目总规则

所有会话和所有 agent 都必须遵守本文件。

## 项目是什么
个人期权交易管理系统：记录期权交易、管理持仓、计算盈亏和 Greeks、跟踪到期/行权/指派事件、按策略（covered call、cash-secured put、垂直价差、iron condor 等）分组查看。
**本系统只做管理与分析，不向任何券商下真实订单。** 接入券商只允许只读数据或 paper trading，且必须由 PM 写进需求并经人工批准。

## 技术栈（可按需修改，修改后同步本节）
### Backend（`backend/`）
- Java 21, Spring Boot 3.x, Gradle (Kotlin DSL)
- 数据库：开发与测试用 H2，以后可换 PostgreSQL；schema 用 Flyway 管理
- REST API，JSON；API 文档用 springdoc-openapi 生成
- 测试：JUnit 5, AssertJ, Spring Boot Test
- 金额与价格一律用 `BigDecimal`，禁止 `double`/`float`；JSON 中金额用字符串传输，避免精度丢失
- 时间：交易时间存 `Instant`，到期日用 `LocalDate`，市场时区为 `America/New_York`

### Frontend（`frontend/`）
- React + TypeScript（strict 模式）+ Vite
- UI 组件：Ant Design（表格、表单多，适合交易管理类界面）
- 服务端数据：TanStack Query；路由：React Router
- 金额计算与显示：前端不做盈亏计算，只显示后端返回的值；格式化用统一的 util
- 测试：Vitest + React Testing Library
- 开发时 Vite proxy 把 `/api` 转发到 `http://localhost:8080`



### MCP server（`mcp/`，FEAT-053，Q285）
- Node + TypeScript，官方 `@modelcontextprotocol/sdk`，stdio 传输，不开端口
- 只做现有 REST API 的薄包装，不做业务计算；后端地址 `OPTIONMGR_API_URL`（默认 `http://localhost:8080`，只允许 localhost）

### 系统测试（QA）
- 后端集成测试：`backend/src/test/java/com/optionmgr/systemtest/`
- 端到端测试：Playwright，放在 `e2e/`

## 常用命令（Windows）
| 用途 | 命令 |
|------|------|
| 后端构建 | `cd backend && gradlew.bat build` |
| 后端运行 | `cd backend && gradlew.bat bootRun`（端口 8080） |
| 前端安装 | `cd frontend && npm install` |
| 前端运行 | `cd frontend && npm run dev`（端口 5173） |
| 前端检查 | `cd frontend && npm run lint && npm run typecheck && npm test` |
| E2E | `cd e2e && npx playwright test`（需前后端都在运行） |
| MCP 构建 / 测试 | `cd mcp && npm install && npm run build`；`npm run typecheck && npm test` |

## 目录约定
```
backend/                   Spring Boot 工程，包名根 com.optionmgr（backend-dev 负责）
frontend/                  React 工程（frontend-dev 负责）
e2e/                       Playwright 端到端测试（qa 负责）
mcp/                       本机 MCP server，包装现有 API 供其他 Claude Code 项目录入交易（backend-dev 负责）
docs/backlog.md            PM 维护的需求列表、优先级、待定问题
docs/decisions.md          已由用户确认的问题（Q 编号），PM 追加
docs/requirements/         PM 写：FEAT-XXX-<short-name>.md（一功能一文件）
docs/api/api-contract.md   API 契约索引 + 通用约定；每个功能一个文件 docs/api/FEAT-XXX.md（backend-dev 负责，frontend-dev 只读）
docs/architecture.md       架构说明（backend-dev 写后端部分，frontend-dev 写前端部分）
docs/test-reports/         QA 写：FEAT-XXX-test-report.md
docs/bugs/                 QA 写：BUG-XXX-<short-name>.md，标明 backend / frontend
```

## 角色
| Agent | 负责 | 可以修改 |
|-------|------|---------|
| pm | 需求、backlog、已定问题 | docs/requirements/, docs/backlog.md, docs/decisions.md |
| backend-dev | 后端实现、API 契约、MCP server | backend/, mcp/, docs/api/, docs/architecture.md |
| frontend-dev | 前端实现 | frontend/, docs/architecture.md |
| qa | 系统测试、E2E、bug 单 | backend/src/test/java/com/optionmgr/systemtest/, e2e/, docs/test-reports/, docs/bugs/ |

## 交接流程（契约优先）
1. **pm** 写需求，状态 `Draft`；需求里写清"需要哪些数据/操作"和"页面上要看到什么"。我审核后改为 `Approved`。
2. **backend-dev** 先只在 `docs/api/FEAT-XXX.md`（并在 `docs/api/api-contract.md` 索引加一行）写出该需求的 API（路径、请求、响应、错误码、示例 JSON），写完即交回（契约阶段）。
3. 契约写完后**三路并行**：
   - **backend-dev** 按契约实现并测试，完成后勾选 `Backend: Done`；
   - **frontend-dev** 按契约实现页面（后端未完成时用 mock 测试），完成后勾选 `Frontend: Done`。契约有问题时提出来，不自行改契约、不改后端；
   - **qa** 按需求和契约先写好后端系统测试和 E2E（此时不要求能跑通）。
   实现中若需改契约，由 backend-dev 改并通知另外两方。
4. 前后端都完成 → 需求状态改为 `Implemented`（由最后完成的那个 dev 改）。
5. **qa** 运行测试：后端集成测试 + Playwright E2E，对照验收标准逐条验证。全部通过改为 `Verified`，否则写 bug（注明 backend 或 frontend）并改为 `Failed`。
6. 对应的 dev 修完 bug → `Implemented` → QA 复测。

**测试分两层（节省时间）：**
- 开发和复测过程中只跑相关测试：后端用 `gradlew.bat test --tests <本功能及受影响的测试类>`；E2E 只跑本功能和受影响的 spec；前端 `npm test -- <相关文件>`。
- 每个需求验证时（qa，commit 前）跑一次：`gradlew.bat build`（全部后端测试）、前端 `npm run lint && npm run typecheck && npm test`、**本需求和受影响的 E2E spec**。dev 不跑全量。"受影响"只算断言里用到本次改动的 testid / 文字 / 错误信息的 spec（grep 确定，通常 2–5 个）；只是页面多显示一种新记录的旧 spec 不算，留给里程碑全量。
- **全量 E2E** 只在每个里程碑结束时、或用户要 push 前跑一次（由 qa），不在每个需求都跑。
- frontend-dev 开发时只跑自己新建或直接修改的测试文件，其余前端测试留给 qa 的全量 `npm test`。

**需求大小：** 每个需求的验收标准控制在 8–10 条左右，文件约 15 KB 以内；超出时 pm 先拆分成多个可独立构建测试的需求。已定问题只引用编号（全文在 `docs/decisions.md`）。

需求状态：`Draft → Approved → Implemented → Verified`（或 `Failed → Implemented`）
**只有人（我）能把 `Draft` 改成 `Approved`。** agent 不得自行批准需求。
纯后端或纯前端的需求，在需求文件里写明，另一侧直接标 `N/A`。

## 领域规则（所有角色都要懂）
- 一张美股期权合约 = 100 股（multiplier 字段保留，不写死）
- 合约唯一标识：标的 + 到期日 + 行权价 + Call/Put
- 方向：Buy to Open / Sell to Open / Buy to Close / Sell to Close
- 平仓盈亏要计入手续费；成本法默认 FIFO
- 期权平仓必须整笔平掉一笔或几笔开仓批次，不支持部分平仓（Q21）；批次可由用户指定，默认是最早的批次（FIFO），平仓保存所选批次（FEAT-051，Q255–Q260）。股票卖出、作废、指派、行权仍按 FIFO
- 到期事件：过期作废、被行权（exercise）、被指派（assignment），指派后生成股票持仓
- 边界情况必须考虑：一笔平仓覆盖多笔开仓、同一合约多次开仓、到期日当天、周末与美股假日、标的拆股
- 所有业务计算（盈亏、成本、保证金）只在后端做，前端不重复实现

## 工作方式
- 小步实现：一次只做一个需求，每个需求可以独立构建和测试
- 每步完成后对应的构建/检查命令必须通过
- 不确定的需求细节：停下来问我，不要猜
- 不提交任何密钥、账号、真实交易数据；`.env` 与 `data/` 不进 git
