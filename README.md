# Inloe DSH Plugin（inloe-dsh-plugin）

本仓库包含 INLOE 的 DSH 插件源码、INLOE DSH Gateway 网关源码，以及网关依赖的招投标工具插件源码。仅提交源码与配置模板，不包含运行时数据、凭据或构建产物。

## 仓库结构

```text
.
├── src/                           # inloe 插件源码（宿主端 + 浏览器客户端）
├── tests/                         # inloe 插件测试
├── resources/                     # 品牌图片等静态资源
├── cordis.patch.yml               # DSH Cordis 插件补丁入口
├── package.json / pnpm-lock.yaml  # 插件依赖与脚本
├── gateway/                       # INLOE DSH Gateway 网关源码
│   ├── src/                       # 任务、审批、运行时、结果归一化、存储、模型配置等
│   ├── test/                      # 网关测试
│   ├── scripts/                   # 压测、e2e、探测、安全扫描等脚本
│   ├── solutions/                 # 行业方案模板、技能、知识文件
│   ├── ontology/                  # 招采本体定义
│   └── package.json               # 网关依赖与脚本
├── plugins/
│   ├── inloe-demo-plugin/         # 网关依赖的招投标工具实现（目录、解析、本体查询、结果提交等）
│   └── inloe-dsh-plugin/          # DSH 工具注册插件（按任务白名单动态注册）
├── scripts/coverage-report.mjs    # 清单覆盖率评测脚本
└── docs/openapi.json              # 网关 OpenAPI 接口规范
```

以下内容未纳入仓库：

- `node_modules/`、`lib/`、`dist/`、`.test-dist/` 等依赖与构建产物
- `gateway/data/` 运行时任务结果、上传文件与作用域数据
- `.env`、密钥文件、`.DS_Store`、`*.tgz`、`*.zip`、日志文件

## inloe 插件功能

### 登录与访问控制
- 对接 Inloe/Java 认证服务完成登录与会话管理，支持管理员权限判断与登录限流
- 登录门与访问控制，按请求识别当前用户；共享 Web 部署下强制关闭网关令牌落盘
- 基于请求上下文注入用户身份，供后续隔离与路由使用

### 多用户隔离
- 按 Inloe 用户划分个人工作区与可访问根目录，分别绑定所有权
- 为每个会话签发/刷新/清理网关令牌，避免不同用户共享网关身份
- 通过 DSH 隔离服务限制跨用户工作区访问，并配合容器沙箱将普通用户的 bash/文件操作路由到对应用户的容器环境；管理员或未开启隔离时回退原有行为
- 侧边栏与设置面板按用户权限展示

### 侧边栏、品牌与设置
- 侧边栏菜单配置与入口管理
- 自定义品牌名称、Logo 与品牌资源
- 设置面板管理认证地址、网关地址、侧边栏项与管理模型

### 数字员工与任务
- 能力目录查询与数字员工配置联动，归一化并透传 Capability Manifest
- 代理任务创建、查询、取消、审批、思考过程与 SSE 流式订阅
- 招采项目查询、创建及项目文档列表查询与 multipart 上传代理
- 快捷任务（Quick Runner）：按能力 Manifest 展示输入清单，支持搜索与筛选能力、选择或新建项目、选择/上传文档、缺项一次性列全并一键采用建议；提交后轮询任务进度、取消任务并校验展示结果信封与原始 JSON

### 应用工坊
- 应用列表、详情、日志与操作代理
- 根据配置生成应用公开访问地址

### 网关会话与记忆
- `GatewayClient` 封装网关调用，按用户会话绑定网关令牌与来源地址
- 手动记忆与自动记忆读写，随用户会话隔离
- 网关会话持久化/清理，兼容单用户桌面与共享 Web 两种模式

### 模型与包管理
- 托管模型与 Provider 配置管理，补丁与密钥脱敏展示
- 插件/技能包安装、查询与操作
- 路由注册、设置存储、配置校验与品牌资源读取

## Gateway 网关功能

### 任务与接口
- 提供内部任务创建、查询、取消、流式事件、审批应答等 HTTP/SSE 接口
- 支持文件上传、任务作用域校验、任务文件归属与大小限制
- 任务事件总线与事件回放，支持断线续接
- 审批待办查询、分页游标、审批超时与审批策略

### 运行时与稳定性
- 可切换 `mock` 与真实 `dsh` 运行时；DSH 运行时支持进程池、并发/租户上限、握手与排队超时
- 进程看门狗、崩溃隔离、孤儿 DSH 进程清扫、启动恢复与临时文件清理
- 多副本部署支持 Redis Pub/Sub 广播、实例标识过滤与任务归属租约
- 任务状态机，超时、取消与配额控制

### 存储与持久化
- 默认内存仓储，可通过环境变量切换 MySQL 持久化
- 任务仓储、技能存储、文件与结果存储分离
- MySQL 不可用时明确返回 503，不静默降级
- 数据库异常分类与重连/恢复支持

### 招采与行业方案
- 招投标评审、招标文件解析、投标问答、招标检查等提示词与结果归一化
- 证据、清单、废标项与结果信封校验
- 投标任务令牌与任务工具白名单
- 12 类行业解决方案模板（电商售后、教育课程、财税合规、政府公告、HR、法务合同、制造业质量、医疗导诊、园区政务、物业服务、销售赋能、信息公司运营等），配套模板、技能、知识文件与推荐问题
- 招采本体定义与查询工具

### 模型配置与运维
- 模型设置读取、加密 API Key 解密、模型补丁与 Provider 能力配置
- 指标采集与 Prometheus 风格指标模块
- 安全扫描、压测、e2e、故障演练、孤儿回收与覆盖率评测脚本

## 本地开发

### inloe 插件

```bash
pnpm install
pnpm test
pnpm build
```

### Gateway 网关

```bash
cd gateway
npm ci
npm test
npm start
```

Gateway 常用环境变量（按需配置，敏感值请使用环境变量或部署密钥，不要写入仓库）：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `PORT` | 网关监听端口 | `8090` |
| `INLOE_RUNTIME` | 运行时：`mock` 或 `dsh` | `mock` |
| `INLOE_STATE_STORE` | 任务仓储：`memory` 或 `mysql` | `memory` |
| `INLOE_REDIS_URL` | Redis Pub/Sub 地址（多副本必填） | 无 |
| `INLOE_STORAGE_ROOT` | 文件存储根目录 | 运行时默认目录 |
| `INLOE_RESULT_ROOT` | 任务结果目录（启动时清理 `.tmp`） | 运行时默认目录 |
| `INLOE_DSH_PROFILE` | DSH 运行时使用的 profile | 无 |
| `INLOE_DSH_MAX_PROCESSES` | DSH 进程池总并发上限 | `8` |
| `INLOE_DSH_MAX_PROCESSES_PER_TENANT` | 单租户并发上限 | `4` |
| `INLOE_APPROVAL_TIMEOUT_MINUTES` | 审批超时分钟数，`0` 关闭 | `0` |
| `INLOE_SECRET_KEY` | 模型密钥加解密密钥 | 无 |
| `INLOE_DB_HOST` / `INLOE_DB_PORT` / `INLOE_DB_USER` / `INLOE_DB_PASSWORD` / `INLOE_DB_NAME` | MySQL 连接配置（启用 MySQL 仓储时） | `127.0.0.1` 等本地默认值 |
