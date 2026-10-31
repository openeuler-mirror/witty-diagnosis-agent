# agents/prompts — 提示词纯数据

每个诊断 agent 一个 `<name>.md`，由 `prompt-loader.ts` 在注册时加载。

## 内容规范

提示词只写诊断领域逻辑：现象澄清、计划模板、证据链要求、报告结构、修复三级方案等。

- 每个 agent 提供中英两版：`<name>.md`（中文）与 `<name>.en.md`（英文），
  由 `prompt-loader.ts` 按配置的 `output_language` 选择，缺失时回退到 `<name>.md`。
- 语言约束统一维护在 `shared/language-lock.ts`，不要在各 agent 正文中另行固定输出语言。
  规则覆盖 reasoning/thinking、回复、工具参数中的自然语言，以及文件标题和正文；
  代码、命令、原始证据、固定协议标记和要求原样转交的输入保持原文。
- 插件每次请求通过真实会话消息及 `parentID` 判断诊断归属，为整个诊断调用链
  （包括委派的 `general`）追加相同语言指令，压缩上下文时也保留该规则。
  独立的其他插件会话不受影响。重新安装或更改语言后须重新加载 OpenCode 插件；
  恢复旧会话的新增内容使用重新加载的配置，不修改历史消息。
- 此机制仅约束模型提示词，不转换、校验或拦截模型的输出，不保证模型始终遵循。
- 不写通用 harness 纪律段落（todo/task 流程、工具使用说明模板等），
  这些由 OpenCode 自身提供，重复声明会与宿主指令冲突。
- agent 名一律使用当前注册名（xuanyuan / fuxi / dayu / kuafu / baize / nuwa / taiyi）。

## 占位符

| 占位符 | 含义 |
|---|---|
| `{{PROJECT_DIR}}` | 当前项目目录 |
| `{{REPORT_DIR}}` | 报告输出目录（config.report.output_dir） |
