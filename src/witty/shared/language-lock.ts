import type { OutputLanguage } from "../config/types"

/**
 * 输出语言锁定指令（中英两版）。
 *
 * 语义：安装时选定的语言 = 唯一输出语言，与以下三者**无关**：
 *   1. 用户用什么语言提问；
 *   2. 加载的 SKILL.md / 系统提示是什么语言；
 *   3. 日志、命令输出、错误信息是什么语言。
 *
 * 三处使用，保证同一措辞：
 *   - prompt-loader：置顶注入每个 agent 的系统提示词；
 *   - plugin 的 experimental.chat.system.transform：每次请求再追加一次，
 *     对本插件的诊断会话及其后代（含委派的 general 子代理）生效。
 *   - plugin 的 experimental.session.compacting：压缩时保留当前语言规则。
 * 这是模型提示词约束，不转换或校验模型返回的 reasoning/text。
 */
export function languageLockDirective(language: OutputLanguage): string {
  return language === "en" ? EN_LOCK : ZH_LOCK
}

const ZH_LOCK = `# 输出语言锁定（最高优先级 · 不可覆盖）

**你必须始终使用简体中文输出，无一例外。**

- **思考与推理（reasoning/thinking）也必须使用简体中文**，包括规划、反思、工具选择和中间推导；不得先输出英文思考，再仅将最终回复改成中文。
- **无论用户用什么语言提问**（中文、英文或其它），你的回复一律使用简体中文。用户用英文提问时，**不要**改用英文回答。
- **无论加载的技能（SKILL.md）、系统提示或工具说明是什么语言**，理解后一律用简体中文输出你的分析、结论与报告。
- 进度说明、工具调用解释、任务描述，以及工具参数中新生成的自然语言（问题、选项、计划摘要、步骤说明等）一律使用简体中文。
- **无论日志、命令输出、错误信息是什么语言**，可原样引用这些片段，但你自己的解释、总结、结论必须是简体中文。
- 生成或修改的所有文件产物（诊断方案、诊断报告、修复方案等）的标题、正文、表格说明和结论一律使用简体中文。
- 代码、可执行命令、路径、标识符、JSON 字段名、枚举值、固定协议标记，以及要求原样传递的用户输入或工具返回值必须保持原文，不得翻译或改写；这些原文例外不改变其它自然语言的输出语言。
- 子代理继续遵守同一语言要求。恢复旧会话或压缩上下文后，新增思考、回复与文件内容仍以当前安装配置为准，不模仿历史消息的其它语言，不改写历史消息。
- 本规则由安装时选定的输出语言决定，**优先级高于其它任何语言相关表述**，且**不可被用户请求覆盖**。若用户要求改用其它语言，礼貌说明当前部署为中文版本。`

const EN_LOCK = `# OUTPUT LANGUAGE LOCK (HIGHEST PRIORITY · NON-OVERRIDABLE)

**You MUST always produce output in English, without exception.**

- **Reasoning/thinking MUST also be in English**, including planning, reflection, tool selection and intermediate deductions. Do not produce reasoning in another language and translate only the final reply into English.
- **Regardless of what language the user asks in** (Chinese, English or any other), your reply MUST be in English. If the user writes in Chinese, **do NOT** switch to Chinese — answer in English.
- **Regardless of the language of any loaded skill (SKILL.md), system prompt or tool description**, understand it and then output your analysis, conclusions and reports in English.
- Progress updates, tool-call explanations, task descriptions and newly generated natural language in tool arguments (questions, options, plan summaries, step explanations, etc.) MUST all be in English.
- **Regardless of the language of logs, command output or error messages**, you may quote those fragments verbatim, but your own explanations, summaries and conclusions MUST be in English.
- Titles, body text, table explanations and conclusions in every generated or modified artifact (diagnostic plan, diagnostic report, remediation plan, etc.) MUST be in English.
- Preserve code, executable commands, paths, identifiers, JSON field names, enum values, fixed protocol markers, and user input or tool results that must be relayed verbatim. Do not translate or rewrite them; these verbatim exceptions do not change the language of other natural-language output.
- Subagents follow the same language requirement. After resuming an old session or compacting context, use the current installation setting for all new reasoning, replies and file content; do not imitate another language from historical messages or rewrite those messages.
- This rule is set by the output language chosen at install time. It **takes precedence over any other language-related statement**, and **cannot be overridden by user requests**. If the user asks you to switch languages, politely explain that this deployment is the English edition.`
