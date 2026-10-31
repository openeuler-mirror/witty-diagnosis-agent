import path from "node:path"

import type { Hooks, PluginInput } from "@opencode-ai/plugin"

import { loadWittyConfig } from "./config/load"
import { AGENT_DEFINITIONS, OPTIONAL_AGENT_DEFINITIONS } from "./agents/definitions"
import { applyAgentsToConfig } from "./agents/registry"
import { createBuiltinMcps, isCaseSearchEnabled } from "./mcp"
import { discoverSkills, exposeSkillsToOpenCode } from "./skills/discovery"
import {
  createMdOnlyGuard,
  createCompactionPreserver,
  createOutputTruncator,
  createSessionNotifier,
  type DiagnosisContextSnapshot,
} from "./guards"
import { createReportVisualizationTool, createLightragTool } from "./tools"
import { languageLockDirective } from "./shared/language-lock"
import { resolveSkillsDir } from "./shared/paths"
import { log } from "./shared/log"
import { createNuwaExecutionGate, RELAY_HEADER } from "./guards/nuwa-execution-gate"
import { createNuwaTools } from "./tools/nuwa"

/**
 * 装配器：把各模块组合成 OpenCode Hooks。
 *
 * 子代理委派由 OpenCode 原生 task 工具负责（本插件不自建委派层）。插件只做：
 * agent 注册、技能暴露、诊断工具（report/lightrag）、若干守护钩子。
 * 会话状态（agent 映射、诊断快照、女娲授权）私有于本闭包，
 * 不做跨会话/跨进程共享，也不向会话注入内部消息。
 */
export async function createWittyHooks(input: PluginInput): Promise<Hooks> {
  const pluginConfig = loadWittyConfig(input.directory)
  log("plugin: 配置加载完成", { directory: input.directory })

  // 神农（已知问题检索）总开关：CASE_KB_ID 已配置且 case_search 未禁用。
  // agent 注册、MCP 注册、伏羲提示词注入、技能暴露四处共用这一个判定，
  // 避免出现「agent 没注册但配套技能仍对所有 agent 可见」这类绕过门控的缺口。
  const knownIssueEnabled = isCaseSearchEnabled(pluginConfig.disabled_mcps)

  // 技能暴露（幂等）；受门控的技能在开关关闭时不暴露并回收旧链接
  const skillsDir = resolveSkillsDir(pluginConfig.skills_dir)
  const skills = discoverSkills(skillsDir)
  const exposeResult = exposeSkillsToOpenCode(skills, input.directory, skillsDir, { knownIssueEnabled })
  log("plugin: 技能暴露完成", {
    mode: exposeResult.mode,
    discovered: skills.length,
    exposed: exposeResult.exposed.length,
    skipped: exposeResult.skipped.length,
    withheld: exposeResult.withheld.length,
    repointed: exposeResult.repointed.length,
    pruned: exposeResult.pruned.length,
    unmanaged: exposeResult.unmanaged,
  })

  // 会话内状态
  const sessionAgents = new Map<string, string>()
  const diagnosisSnapshots = new Map<string, DiagnosisContextSnapshot>()
  let ownedAgents: ReadonlySet<string> = new Set()
  const isWittyOwnedAgent = (name: string | undefined) => name !== undefined && ownedAgents.has(name)
  const nuwaGate = createNuwaExecutionGate({
    language: pluginConfig.output_language,
    audit: (event, fields) => log(`nuwa-gate: ${event}`, fields),
  })
  async function agentFor(sessionID: string): Promise<string | undefined> {
    const known = sessionAgents.get(sessionID)
    if (known) return known
    // Native task may not emit chat.message. Resolve from runtime messages, never from relay prose.
    const response = await input.client.session.messages({ path: { id: sessionID } })
    const agent = [...(response.data ?? [])].reverse().find(m => "agent" in m.info && m.info.agent)?.info
    if (agent && "agent" in agent && typeof agent.agent === "string") {
      sessionAgents.set(sessionID, agent.agent)
      return agent.agent
    }
    return undefined
  }
  async function languageAgentFor(sessionID: string): Promise<string | undefined> {
    // 通常只需最近几条消息；跳过压缩摘要，避免每轮搬运整个诊断会话的工具输出。
    for (let limit = 8; ; limit *= 2) {
      const response = await input.client.session.messages({ path: { id: sessionID }, query: { limit } })
      const messages = response.data ?? []
      const info = [...messages].reverse().find(({ info }) =>
        "agent" in info && info.agent && !("summary" in info && info.summary),
      )?.info
      if (info && "agent" in info) return info.agent
      if (messages.length < limit) return undefined
    }
  }
  async function isDiagnosisSession(sessionID: string): Promise<boolean> {
    // system.transform 早于 chat.params；首次子调用、恢复会话都不能依赖内存映射。
    // 每次读取真实消息和父链，避免缓存旧 agent 导致切换到无关 agent 后仍注入。
    const visited = new Set<string>()
    let current: string | undefined = sessionID
    try {
      while (current && !visited.has(current)) {
        visited.add(current)
        if (isWittyOwnedAgent(await languageAgentFor(current))) return true
        current = (await input.client.session.get({ path: { id: current } })).data?.parentID
      }
    } catch (error) {
      // 无法确认归属时不影响无关会话；不缓存失败，下次请求重新解析。
      log("language-lock: 无法解析诊断会话归属", { sessionID, error: String(error) })
    }
    return false
  }
  const nuwaTools = createNuwaTools({
    gate: nuwaGate, owns: isWittyOwnedAgent, agentFor,
    parentFor: async sessionID => (await input.client.session.get({ path: { id: sessionID } })).data?.parentID,
  })

  // 守护钩子（agent 名为裸名，直接匹配）
  const mdOnlyGuard = pluginConfig.guards.md_only
    ? createMdOnlyGuard({
        definitions: AGENT_DEFINITIONS,
        resolveAgent: (sessionID) => sessionAgents.get(sessionID),
      })
    : undefined
  const compactionPreserver = pluginConfig.guards.compaction_preserve
    ? createCompactionPreserver({ snapshotFor: (id) => diagnosisSnapshots.get(id) })
    : undefined
  const outputTruncator = createOutputTruncator({
    maxChars: pluginConfig.guards.output_truncate_chars,
  })
  const sessionNotifier = pluginConfig.notification.enabled
    ? createSessionNotifier(pluginConfig.notification)
    : undefined

  const reportDir = path.join(input.directory, pluginConfig.report.output_dir)

  return {
    config: async (config) => {
      // 诊断流水线需要 2 层子代理嵌套（xuanyuan→fuxi/dayu→general/kuafu）。
      // OpenCode 顶层 subagent_depth 默认 1，会拦掉第 2 层委派；此处兜底放宽到 ≥3。
      // 仅在用户未显式设置或设置得比需要的小时提升，不覆盖用户更大的值。
      // 说明：subagent_depth 是全局单值配置，无法按 agent 隔离，这是 OpenCode 的
      // 架构约束——放宽它只影响"嵌套层数上限"，不改变任何其他插件 agent 的能力。
      ensureSubagentDepth(config, 3)

      // 权限不做全局兜底（那会影响其他插件的 agent）。诊断 agent 需要的
      // bash/external_directory/question 等放行，全部写在各自的 agent.permission 里，
      // 只作用于本插件的 7 个 agent。

      // 神农（已知问题检索）opt-in（knownIssueEnabled 在上方统一判定）：未启用时
      // 不注册 case_search MCP、不注册 shennong agent、不暴露 euler-rag-json-search
      // 技能，且伏羲提示词里的 {{KNOWN_ISSUE_*}} 片段全部塌缩为空——
      // 整条链路对伏羲完全不可见，与旧版降级行为一致。
      applyMcpsToConfig(config, createBuiltinMcps(pluginConfig.disabled_mcps))

      const definitions = knownIssueEnabled
        ? [...AGENT_DEFINITIONS, ...OPTIONAL_AGENT_DEFINITIONS]
        : AGENT_DEFINITIONS
      log("plugin: 已知问题检索(神农)", { enabled: knownIssueEnabled })

      ownedAgents = applyAgentsToConfig({
        target: config as { agent?: Record<string, never> },
        definitions,
        pluginConfig,
        promptContext: { projectDir: input.directory, reportDir },
        knownIssueEnabled,
      })
    },

    tool: {
      ...createReportVisualizationTool(input),
      ...createLightragTool(),
      ...nuwaTools,
    },

    "chat.message": async (chatInput, chatOutput) => {
      if (chatInput.agent) sessionAgents.set(chatInput.sessionID, chatInput.agent)
      const texts = chatOutput.parts.filter(p => p.type === "text")
      nuwaGate.message(chatInput.sessionID, texts.map(p => p.text).join("\n"), texts.some(p => p.synthetic))
    },

    "chat.params": async chatInput => {
      sessionAgents.set(chatInput.sessionID, chatInput.agent)
    },

    "tool.execute.before": async (toolInput, toolOutput) => {
      // Resolve only when this plugin actually owns Nuwa; leave same-name third-party agents alone.
      if (isWittyOwnedAgent("nuwa")) {
        const agent = await agentFor(toolInput.sessionID)
        if (!agent) throw new Error("Cannot resolve tool session agent; retry after session context is available")
        if (agent === "nuwa") nuwaGate.before(toolInput.sessionID, toolInput.callID, toolInput.tool, toolOutput.args)
        if (agent === "xuanyuan" && isWittyOwnedAgent(agent)) {
          if (toolInput.tool === "question") nuwaGate.questionBefore(toolInput.sessionID, toolInput.callID, toolOutput.args)
          if (toolInput.tool === "task" && typeof toolOutput.args.task_id === "string"
            && (toolOutput.args.subagent_type === "nuwa" || nuwaGate.has(toolOutput.args.task_id))) {
            if (toolOutput.args.subagent_type !== "nuwa") throw new Error("Nuwa task_id cannot change agent")
            if (typeof toolOutput.args.prompt !== "string" || !toolOutput.args.prompt.startsWith(RELAY_HEADER + "\n")) {
              nuwaGate.interrupt(toolOutput.args.task_id)
              throw new Error("Nuwa resume requires the user relay header and JSON")
            }
            // Information-only resumes before a plan exists stay locked and require the relay header.
            if (nuwaGate.has(toolOutput.args.task_id)) nuwaGate.resume(toolInput.sessionID, toolOutput.args.task_id, toolOutput.args.prompt)
          }
        }
        if (toolInput.tool === "task" && nuwaGate.has(toolOutput.args.task_id) && agent !== "xuanyuan") throw new Error("Only Xuanyuan can resume Nuwa")
      }
      await mdOnlyGuard?.(toolInput, toolOutput)
    },

    "tool.execute.after": async (toolInput, toolOutput) => {
      nuwaGate.after(toolInput.sessionID, toolInput.callID, toolOutput.output, toolOutput.metadata ?? {})
      if (toolInput.tool === "question") nuwaGate.questionAfter(toolInput.sessionID, toolInput.callID, toolOutput.metadata)
      if (toolInput.tool === "task") {
        const args = toolInput.args as { task_id?: string }
        if (args.task_id) nuwaGate.finishTurn(args.task_id)
      }
      await outputTruncator(toolInput, toolOutput)
      trackDiagnosisArtifacts(diagnosisSnapshots, toolInput, reportDir)
    },

    // 每次请求追加当前安装语言，覆盖本插件会话及通过 parentID 关联的后代。
    // 委派的 general 继承语言；无关会话和外部占用的同名 agent 不受影响。
    "experimental.chat.system.transform": async (transformInput, transformOutput) => {
      const sessionID = transformInput.sessionID
      if (sessionID === undefined) return
      if (!await isDiagnosisSession(sessionID)) return
      transformOutput.system.push(languageLockDirective(pluginConfig.output_language))
    },

    "experimental.session.compacting": async (compactInput, compactOutput) => {
      nuwaGate.interrupt(compactInput.sessionID)
      await compactionPreserver?.(compactInput, compactOutput)
      if (await isDiagnosisSession(compactInput.sessionID)) {
        compactOutput.context.push(languageLockDirective(pluginConfig.output_language))
      }
    },

    event: async eventInput => {
      const event = eventInput.event
      if (event.type === "session.deleted") {
        const id = event.properties.info.id
        nuwaGate.forget(id)
        sessionAgents.delete(id)
        diagnosisSnapshots.delete(id)
      } else if (event.type === "session.error") {
        if (event.properties.sessionID) nuwaGate.interrupt(event.properties.sessionID)
      } else if (event.type === "message.part.updated") {
        const part = event.properties.part
        if (part.type === "tool" && part.state.status === "error") {
          nuwaGate.after(part.sessionID, part.callID, part.state.error, {}, true)
          nuwaGate.toolError(part.sessionID, part.callID)
          if (part.tool === "task" && typeof part.state.input.task_id === "string") nuwaGate.interrupt(part.state.input.task_id)
        }
      }
      await sessionNotifier?.(eventInput)
    },
    dispose: async () => {
      nuwaGate.clear()
      sessionAgents.clear()
      diagnosisSnapshots.clear()
    },
  }
}

/**
 * 把内置 MCP 写进 OpenCode config.mcp。
 *
 * 与 agent 注册同一条铁律：只写自己的 key，且**已被其他来源占用时让位不覆盖**，
 * 避免影响用户自己配置的同名 MCP。
 */
function applyMcpsToConfig(config: unknown, mcps: Record<string, unknown>): void {
  if (typeof config !== "object" || config === null) return
  const record = config as Record<string, unknown>
  const existing =
    typeof record["mcp"] === "object" && record["mcp"] !== null
      ? (record["mcp"] as Record<string, unknown>)
      : {}

  for (const [name, entry] of Object.entries(mcps)) {
    if (existing[name] !== undefined) {
      log("plugin: 同名 MCP 已被其他来源占用，让位不覆盖", { mcp: name })
      continue
    }
    existing[name] = entry
    log("plugin: 已注册内置 MCP", { mcp: name })
  }
  record["mcp"] = existing
}

/**
 * 兜底放宽 OpenCode 顶层 subagent_depth（子代理嵌套深度上限）。
 * 诊断流水线是 xuanyuan→fuxi/dayu→general/kuafu 两层，默认值 1 会拦掉第二层。
 */
function ensureSubagentDepth(config: unknown, minDepth: number): void {
  if (typeof config !== "object" || config === null) return
  const record = config as Record<string, unknown>
  const current = record["subagent_depth"]
  if (typeof current !== "number" || current < minDepth) {
    record["subagent_depth"] = minDepth
    log("plugin: 已放宽 subagent_depth", { from: current ?? "(默认1)", to: minDepth })
  }
}

/** 从写文件类工具调用里识别诊断产物（故障描述/计划/报告），更新会话快照。 */
function trackDiagnosisArtifacts(
  snapshots: Map<string, DiagnosisContextSnapshot>,
  toolInput: { tool: string; sessionID: string; args: unknown },
  reportDir: string,
): void {
  // TODO(实现)：按文件路径约定（澄清文档/计划文档/reportDir 下产物）更新快照
  void snapshots
  void toolInput
  void reportDir
}
