# 性能剖析分析台

登记性能剖析剖面，核对操作前后的资源传输时间序列及脚本加载差异。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 剖析剖面 | `profile` | 剖析剖面 | 剖面名称、采集时刻、页面URL |
| 资源捆包 | `bundle` | 资源捆包 | 捆包名称、文件数量、总体积 |
| 拆包分片 | `chunk` | 拆包分片 | 分片编号、所属捆包、分片尺寸 |
| 加载时序 | `waterfall` | 加载时序 | 请求编号、资源路径、耗时毫秒 |
| 脚本开销 | `scriptcost` | 脚本开销 | 脚本路径、解析耗时、执行耗时 |
| 布局偏移 | `layout` | 布局偏移 | 偏移分数、触发元素、记录时刻 |
| 绘制事件 | `paint` | 绘制事件 | 事件类型、涉及元素、发生时刻 |
| 缓存策略 | `cache` | 缓存策略 | 资源路径、缓存命中、过期策略 |
| 预加载项 | `prefetch` | 预加载项 | 目标路径、预载策略、触发时机 |
| 字体加载 | `font` | 字体加载 | 字体名称、文件格式、加载耗时 |
| 图片加载 | `image` | 图片加载 | 图片路径、原始尺寸、压缩比 |
| 三方脚本 | `thirdparty` | 三方脚本 | 脚本来源、注入方式、加载后果 |
| DOM节点 | `dom` | DOM节点 | 节点标签、子节点数、渲染时刻 |
| 懒加载项 | `lazy` | 懒加载项 | 组件路径、可见阈值、触发滚动 |
| 摇树结果 | `tree` | 摇树结果 | 入口模块、移除导出、回收体积 |
| 性能报告 | `report` | 性能报告 | 报告标题、覆盖版本、生成时刻 |
| 性能基线 | `baseline` | 性能基线 | 基线版本、测量指标、基线数值 |
| 对比分析 | `compare` | 对比分析 | 基准剖面、目标剖面、差异比率 |

## 生产图册与档案迁移复核（本次升级）

仓库内另有独立的“现场路线图册”页面 `desk.html`（导航栏“查阅路线图册”或直接访问 `/desk.html`）：
点击「查看沿线剖面」会按需动态加载 `profile.js` 渲染北岭步道三段剖面。该脚本的磁盘产物与
开发服务器原始响应体都精确校准为 **579 B**（`vite.config.ts` 中的 `rawAtlasProfileScript`
中间件对 `/profile.js` 直接回传原始字节，避免 Vite 转换与内联 sourcemap 膨胀；
页面内用 `fetch(arrayBuffer)` 与 Resource Timing 交叉计量并显示真实字节数）。

图册页「捕获实测凭证」会把凭证写入共享队列 `perf-profile-desk:atlas-captures`；
「重新实测同名资源」生成的是独立的 `new-measurement` 凭证，**不会**按资源同名默认关联旧手录档。

工作台新增 **档案迁移复核** 路由 `/migration`（左侧导航入口），并在 `/baseline`
页面内嵌「性能基线 · 待复核清单」面板，核心规则与数据：

- 数据键 `perf-profile-desk:migration-v1`：`credentials`（实测凭证）、`archives`
  （浏览器原手录档案与分阶段迁移状态）、`reviews`（复查/确认单）、`activityLog`。
- 迁移五阶段：读取旧手录档案 → 转换新版格式（手录原值快照永久保留）→ 凭证来源识别
  （区分 `measured` / `hand` / `new-measurement`，禁止按同名合并）→ 迁移阶段确认（闸门）
  → 同步待复核清单。支持开始、推进、模拟中途退出（进度持久化）、恢复、阶段确认；
  完成后自动为手录档生成“再次申请”复查，不回填原已领复查。
- 叙事种子状态：`CRED-PROFILE-579`（profile.js 真实传输 579 B，SHA-256 已留痕）；
  旧手录档 `HAND-PROFILE-001`（同名 profile.js，手录 640 B）停在「凭证来源识别」中断；
  复查 `REV-20261209-01` 已由复查员林岚按 579 B 真实脚本认领并发起 BASE-0005（数值 0 草稿）确认。
- 从基线「重开复查」会给出逐来源判定：已校验实测证据可**直接在原确认中使用**（一键把
  BASE-0005 的 0 订正为 579 并落盘为已确认）；未完成迁移的旧手录来源虽有原文件，
  也必须等对应迁移阶段确认后**再次申请**；“尝试采用手录值”会被守卫拒绝并并列展示 640/579。
- 旧报告（`/report` 的 REPO-0005 与迁移台“旧报告手录数值回溯”）始终可读回原手录 640 B。
- 同一 localStorage 键的 `storage` 事件驱动跨窗口（两个浏览器窗口）状态同步。
- 自动化/脚本核验门面：浏览器控制台调用 `window.__PERF_DESK__`，提供
  `getState / verdict / reopenReview / confirmOriginalReview / tryApplyHandValue /
  startMigration / resumeMigration / interruptMigration / advanceStage / confirmStage /
  reapplyForArchive / createReviewForCredential / readLegacyHandValue / resetScenario`。

纯领域规则在 `frontend/src/domain/migration.ts`（无 DOM 依赖，可单测），
持久化在 `frontend/src/data/scenario-store.ts`，动作编排与基线行联动在
`frontend/src/api/scenario-service.ts`，界面为 `src/views/MigrationView.vue` 与
`src/components/ReviewListPanel.vue`。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `perf-profile-desk:entries` 这一项，或调用 `resetModule(模块)`。
