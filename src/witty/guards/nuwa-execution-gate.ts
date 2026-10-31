import { createHash, randomUUID } from "node:crypto"
import { z } from "zod"

export const RELAY_HEADER = "【Xuanyuan→Nuwa·用户回传】"
export const APPROVAL_PREFIX = "NUWA_APPROVAL:"
const TTL = 15 * 60_000
const READ_TOOLS = new Set(["read", "glob", "grep", "list", "webfetch", "websearch", "todowrite", "todoread"])

const actionSchema = z.discriminatedUnion("tool", [
  // Match OpenCode's native bash arguments exactly. timeout is milliseconds.
  // Human-readable text belongs to step.explanation, not executable arguments.
  z.object({ tool: z.literal("bash"), args: z.object({ command: z.string().min(1), workdir: z.string().optional(), timeout: z.number().int().positive().optional() }).strict() }),
  z.object({ tool: z.literal("edit"), args: z.object({ filePath: z.string().min(1), oldString: z.string(), newString: z.string(), replaceAll: z.boolean().optional() }).strict() }),
  z.object({ tool: z.literal("write"), args: z.object({ filePath: z.string().min(1), content: z.string() }).strict() }),
  z.object({ tool: z.literal("apply_patch"), args: z.object({ patchText: z.string().min(1) }).strict() }),
])
const executionPolicySchema = z.object({
  backup: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("steps") }).strict(),
    z.object({ mode: z.literal("external"), evidence: z.string().trim().min(1) }).strict(),
    z.object({ mode: z.literal("not_required"), reason: z.string().trim().min(1) }).strict(),
  ]),
  rollback: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("steps") }).strict(),
    z.object({ mode: z.literal("manual"), reason: z.string().trim().min(1) }).strict(),
  ]),
  verification: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("steps") }).strict(),
    z.object({ mode: z.literal("deferred"), reason: z.string().trim().min(1) }).strict(),
  ]),
}).strict()
export const planSchema = z.object({
  kind: z.enum(["precheck", "repair"]).optional(),
  target: z.string().trim().min(1),
  account: z.string().trim().min(1),
  auth_method: z.enum(["ansible", "ssh-key", "credential-ref", "existing-session"]),
  credential_ref: z.string().trim().min(1).optional(),
  ssh_ready: z.boolean(),
  connection: z.object({
    inventory: z.string().regex(/^\//, "Inventory must be an absolute path"),
    host: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/).refine(v => v !== "all" && v !== "ungrouped", "Select one explicit inventory host"),
    port: z.number().int().min(1).max(65535),
    become: z.boolean(),
    become_user: z.string().trim().min(1).optional(),
  }).strict().optional(),
  summary: z.string().trim().min(1),
  source: z.object({
    report: z.string().trim().min(1),
    recommendation_id: z.string().trim().min(1),
    context: z.record(z.string(), z.unknown()).optional(),
  }).strict().optional(),
  execution_policy: executionPolicySchema.optional(),
  steps: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
    stage: z.enum(["backup", "precheck", "repair", "verify", "rollback"]),
    risk: z.enum(["LOW", "MEDIUM", "HIGH"]),
    explanation: z.string().min(1),
    success_criteria: z.string().min(1),
    action: actionSchema,
  }).strict()).min(1).max(40),
}).strict().superRefine((plan, ctx) => {
  if (plan.auth_method === "ansible" && !plan.connection) ctx.addIssue({ code: "custom", message: "Ansible requires existing inventory connection context" })
  if (plan.connection && plan.auth_method !== "ansible") ctx.addIssue({ code: "custom", message: "Connection context requires Ansible authentication" })
  if (new Set(plan.steps.map(s => s.id)).size !== plan.steps.length) ctx.addIssue({ code: "custom", message: "Duplicate step id" })
  if (plan.auth_method === "credential-ref" && !plan.credential_ref) ctx.addIssue({ code: "custom", message: "Missing credential reference (never provide the secret)" })
  if (plan.kind === "precheck") {
    if (plan.auth_method !== "ansible") ctx.addIssue({ code: "custom", message: "Remote prechecks reuse Ansible" })
    if (plan.execution_policy) ctx.addIssue({ code: "custom", message: "Prechecks do not have repair/backup/recovery policies" })
    if (plan.steps.some(s => s.stage !== "precheck" || s.action.tool !== "bash")) ctx.addIssue({ code: "custom", message: "Precheck plans contain only approved read-only bash precheck steps" })
    return
  }
  if (!plan.ssh_ready) ctx.addIssue({ code: "custom", message: "Repair requires a ready connection; register a precheck first" })
  const backup = plan.execution_policy?.backup.mode ?? "steps"
  const rollback = plan.execution_policy?.rollback.mode ?? "steps"
  const verification = plan.execution_policy?.verification.mode ?? "steps"
  const required: Array<"backup" | "repair" | "verify" | "rollback"> = ["repair"]
  if (backup === "steps") required.push("backup")
  if (rollback === "steps") required.push("rollback")
  if (verification === "steps") required.push("verify")
  for (const stage of required) {
    if (!plan.steps.some(s => s.stage === stage)) ctx.addIssue({ code: "custom", message: `Missing ${stage} step` })
  }
  if (backup !== "steps" && plan.steps.some(s => s.stage === "backup")) ctx.addIssue({ code: "custom", message: "Backup steps conflict with declared policy" })
  if (rollback === "manual" && plan.steps.some(s => s.stage === "rollback")) ctx.addIssue({ code: "custom", message: "Manual recovery cannot contain automatic rollback steps" })
  const forward = plan.steps.filter(s => s.stage !== "rollback")
  if (backup === "steps" && forward.find(s => s.stage !== "precheck")?.stage !== "backup") ctx.addIssue({ code: "custom", message: "Start with backup after any read-only prechecks" })
  if (verification === "steps" && forward.at(-1)?.stage !== "verify") ctx.addIssue({ code: "custom", message: "End with verification" })
  if (plan.steps.some(s => s.stage === "verify" && s.action.tool !== "bash")) ctx.addIssue({ code: "custom", message: "Verification must assert success through a bash exit status" })
})
export type NuwaPlan = z.infer<typeof planSchema>
type Phase = "waiting" | "approved" | "executing" | "recovering" | "finished" | "rejected"
type Entry = {
  sessionID: string; parentID: string; plan: NuwaPlan; planId: string; phase: Phase; expires: number
  cursor: number; rollbackCursor: number; failed: boolean; relay?: string
  presentedAt?: number; approvedAt?: number
  inFlight?: { callID: string; step: NuwaPlan["steps"][number]; startedAt: number }
  records: Array<{ step: string; tool: string; args: unknown; output: string; exit?: number; success: boolean; started_at: number; finished_at: number }>
}
type Question = { entry: Entry; count: number; confirm: string }
type AuditFields = Record<string, string | number | boolean | undefined>

/** Stable parameter binding, not a shell parser or a substitute for host sandboxing. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`
  return JSON.stringify(value) ?? "null"
}

function digest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex").slice(0, 12)
}

function compact(value: string, limit = 180): string {
  const text = value.replace(/\s+/g, " ").trim()
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/** Display only the payload sent to the remote host, not the repeated Ansible wrapper. */
function displayCommand(command: string): string {
  const redacted = command
    .replace(/((?:ansible_ssh_pass|ansible_password|password)\s*[=:]\s*)(?:'[^']*'|"[^"]*"|\S+)/gi, "$1<redacted>")
  const module = redacted.match(/\s-m\s+(?:ansible\.builtin\.)?([\w.]+)(?:\s|$)/)?.[1]
  const payload = redacted.match(/\s-a\s+(['"])([\s\S]*)\1\s*$/)?.[2]
  if (payload) return compact(payload, 260)
  if (module === "ping") return "Ansible ping"
  return compact(redacted, 260)
}

function displayAction(step: NuwaPlan["steps"][number], zh: boolean): string {
  const action = step.action
  if (action.tool === "bash") return displayCommand(action.args.command)
  if (action.tool === "edit") return `${zh ? "修改文件" : "Edit file"}: ${action.args.filePath}`
  if (action.tool === "write") return `${zh ? "写入文件" : "Write file"}: ${action.args.filePath}`
  return zh ? "应用已登记补丁" : "Apply the registered patch"
}

export type NuwaApprovalPayload = {
  approval: {
    target: string
    account: string
    risk: NuwaPlan["steps"][number]["risk"]
    scope: string
    commands: Array<{
      id: string
      stage: NuwaPlan["steps"][number]["stage"]
      risk: NuwaPlan["steps"][number]["risk"]
      description: string
      command: string
      success_criteria: string
      requires_separate_confirmation?: true
    }>
    safeguards?: { backup: string; failure_handling: string; verification: string }
    warnings?: string[]
  }
  confirmation: {
    question: string
    options: Array<{ label: string; description: string }>
  }
}

/** Structured user-facing approval data. The immutable full plan remains bound in Entry. */
export function buildApprovalPayload(plan: NuwaPlan, language: "zh" | "en" = "zh"): NuwaApprovalPayload {
  const zh = language === "zh"
  const highest = plan.steps.some(s => s.risk === "HIGH") ? "HIGH" : plan.steps.some(s => s.risk === "MEDIUM") ? "MEDIUM" : "LOW"
  const warnings: string[] = []
  const context = plan.source?.context
  if (context?.target_mismatch === true) {
    const expected = typeof context.report_target === "string" ? context.report_target : undefined
    warnings.push(zh
      ? `⚠️ 诊断目标与连接目标不一致${expected ? `：报告为 ${expected}` : ""}；必须先核验身份，不匹配立即停止。`
      : `⚠️ The diagnosis and connection targets differ${expected ? `; report target: ${expected}` : ""}. Verify identity first and stop on mismatch.`)
  }
  const policy = plan.execution_policy
  const safeguards = policy ? {
    backup: policy.backup.mode === "steps" ? (zh ? "按计划执行" : "Included in the plan") : compact("evidence" in policy.backup ? policy.backup.evidence : policy.backup.reason, 120),
    failure_handling: policy.rollback.mode === "steps" ? (zh ? "执行已登记回滚" : "Run the registered rollback") : compact(policy.rollback.reason, 120),
    verification: policy.verification.mode === "steps" ? (zh ? "按计划验证" : "Included in the plan") : compact(policy.verification.reason, 120),
  } : undefined
  const count = plan.steps.length
  return {
    approval: {
      target: plan.target,
      account: `${plan.account}${plan.connection?.become ? ` → ${plan.connection.become_user ?? "root"}` : ""}`,
      risk: highest,
      scope: compact(plan.summary),
      commands: plan.steps.map(step => ({
        id: step.id,
        stage: step.stage,
        risk: step.risk,
        description: compact(step.explanation, 160),
        command: displayAction(step, zh),
        success_criteria: compact(step.success_criteria, 160),
        ...(step.risk === "HIGH" ? { requires_separate_confirmation: true as const } : {}),
      })),
      ...(safeguards ? { safeguards } : {}),
      ...(warnings.length ? { warnings } : {}),
    },
    confirmation: {
      question: zh ? `是否确认按计划执行以上 ${count} 条命令？` : `Confirm planned execution of the ${count} commands above?`,
      options: [
        { label: zh ? "确认执行" : "Confirm execution", description: zh ? "按计划条件执行上述命令" : "Run the commands under the stated plan conditions" },
        { label: zh ? "取消" : "Cancel", description: zh ? "不执行任何命令" : "Do not run any command" },
      ],
    },
  }
}

function sensitiveInventoryReference(args: unknown, inventory?: string): boolean {
  const text = canonical(args)
  return /(?:^|["'])\/[^"']*\.witty-diagnosis-agent\/ansible(?:\/|["'])/.test(text)
    || Boolean(inventory && text.includes(JSON.stringify(inventory)))
}

/** Reject a few unambiguous destructive patterns. This is deliberately not advertised as exhaustive. */
export function forbiddenCommand(command: string): boolean {
  return /--no-preserve-root|\bmkfs(?:\.[\w]+)?\b|\bdd\b[^\n]*\bof=\/dev\/(?:sd|nvme|vd)|>\s*\/dev\/(?:sd|nvme|vd)|:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&/i.test(command)
    || /\brm\s+(?:-\S+\s+)*(?:["']?\/(?:\*|home(?:\/[^\s;]+)?|Users(?:\/[^\s;]+)?)?["']?|["']?~\/?["']?|["']?\$\{?HOME\}?\/?["']?)(?=\s|[;&|]|$)/.test(command)
    || /\bchmod\s+-R\s+777\s+\//.test(command)
    || /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:sh|bash)\b/.test(command)
}

export function createNuwaExecutionGate(options: { now?: () => number; language?: "zh" | "en"; audit?: (event: string, fields: AuditFields) => void } = {}) {
  const now = options.now ?? Date.now
  const entries = new Map<string, Entry>()
  const questions = new Map<string, Question>()
  const zh = options.language !== "en"
  const audit = (event: string, fields: AuditFields = {}) => options.audit?.(event, fields)
  function deny(code = "LOCKED", detail?: string): never {
    audit("deny", { code, detail })
    throw new Error(`Nuwa execution locked / 女娲执行已锁定 [${code}]${detail ? `：${detail}` : ""}。返回【需要交互】，不要重复确认同一计划；按错误码修正后重新登记。`)
  }
  const get = (id: string) => {
    const entry = entries.get(id)
    if (entry && entry.expires <= now()) { forget(id); return undefined }
    return entry
  }
  function forget(id: string) {
    for (const [sid, entry] of entries) {
      if (sid === id || entry.parentID === id) {
        entries.delete(sid)
        for (const [key, question] of questions) if (question.entry === entry) questions.delete(key)
      }
    }
  }
  function lock(entry: Entry, phase: "waiting" | "rejected" = "waiting") {
    entry.phase = phase
    entry.relay = undefined
    for (const [key, question] of questions) if (question.entry === entry) questions.delete(key)
  }
  function register(sessionID: string, parentID: string, input: unknown) {
    for (const id of entries.keys()) get(id)
    const plan = planSchema.parse(input)
    if (canonical(plan).length > 24_000) throw new Error("Plan too large; split remediation into separately reviewed plans")
    for (const step of plan.steps) {
      if (step.action.tool === "bash" && forbiddenCommand(step.action.args.command)) throw new Error(`Forbidden command in ${step.id}`)
    }
    if (get(sessionID)?.inFlight) throw new Error("Cannot replace a plan while a tool is running")
    forget(sessionID)
    // Nonce invalidates a prior approval even when an identical plan is registered again.
    const planId = createHash("sha256").update(sessionID + canonical(plan) + randomUUID()).digest("hex")
    const entry: Entry = { sessionID, parentID, plan, planId, phase: "waiting", expires: now() + TTL, cursor: 0, rollbackCursor: 0, failed: false, records: [] }
    entries.set(sessionID, entry)
    audit("register", { sessionID, parentID, planId: planId.slice(0, 12), phase: entry.phase, steps: plan.steps.length })
    return { plan_id: planId, approval_question: APPROVAL_PREFIX + planId, plan: structuredClone(plan) }
  }
  function approvalPayload(parentID: string, approvalQuestion: string) {
    const entry = [...entries.values()].find(e => e.parentID === parentID && APPROVAL_PREFIX + e.planId === approvalQuestion)
    if (!entry || !get(entry.sessionID)) deny("PLAN_NOT_FOUND")
    if (!["waiting", "rejected"].includes(entry.phase) || entry.inFlight || entry.records.length) deny("PLAN_NOT_APPROVABLE")
    entry.presentedAt = now()
    entry.expires = now() + TTL
    audit("approval_presented", { sessionID: entry.sessionID, parentID, planId: entry.planId.slice(0, 12), steps: entry.plan.steps.length })
    return buildApprovalPayload(entry.plan, zh ? "zh" : "en")
  }
  function questionBefore(parentID: string, callID: string, args: Record<string, unknown>) {
    const requested = Array.isArray(args.questions) ? args.questions : []
    const selectors = requested.map(q => q && typeof q === "object" ? (q as { question?: unknown }).question : undefined)
      .filter((q): q is string => typeof q === "string" && q.startsWith(APPROVAL_PREFIX))
    if (!selectors.length) {
      const waiting = [...entries.values()].some(entry => entry.parentID === parentID && ["waiting", "rejected"].includes(entry.phase))
      if (waiting) deny("APPROVAL_TOKEN_MISSING", "存在待确认的 Nuwa 计划，question 必须原样使用 approval_question")
      return
    }
    if (selectors.length !== 1 || requested.length !== 1) deny("APPROVAL_QUESTION_INVALID")
    const entry = [...entries.values()].find(e => e.parentID === parentID && APPROVAL_PREFIX + e.planId === selectors[0])
    if (!entry || !get(entry.sessionID)) deny("PLAN_NOT_FOUND")
    if (!["waiting", "rejected"].includes(entry.phase) || entry.inFlight || entry.records.length) deny("PLAN_NOT_APPROVABLE")
    if (entry.presentedAt === undefined) deny("APPROVAL_NOT_PRESENTED", "必须先调用 nuwa_approval 向用户展示结构化命令")
    lock(entry)
    entry.expires = now() + TTL
    const payload = buildApprovalPayload(entry.plan, zh ? "zh" : "en")
    const confirm = payload.confirmation.options[0].label
    const options = payload.confirmation.options
    const items = [{
      header: zh ? "修复计划" : "Repair plan",
      question: payload.confirmation.question,
      multiple: false, options,
    }]
    for (const command of payload.approval.commands.filter(command => command.requires_separate_confirmation)) {
      items.push({
        header: zh ? "确认高风险操作" : "Confirm high-risk action",
        question: zh ? `是否确认执行高风险操作“${command.description}”？` : `Confirm the high-risk action “${command.description}”?`,
        multiple: false, options,
      })
    }
    args.questions = items
    questions.set(`${parentID}:${callID}`, { entry, count: items.length, confirm })
    audit("question_before", { sessionID: entry.sessionID, parentID, planId: entry.planId.slice(0, 12), callID, questions: items.length })
  }
  function questionAfter(parentID: string, callID: string, metadata: unknown) {
    const key = `${parentID}:${callID}`
    const pending = questions.get(key)
    questions.delete(key)
    if (!pending || get(pending.entry.sessionID) !== pending.entry) return
    const answers = metadata && typeof metadata === "object" ? (metadata as { answers?: unknown }).answers : undefined
    // Only native question tool metadata is evidence; never parse prose or a relay's user_words.
    const approved = Array.isArray(answers) && answers.length === pending.count
      && answers.every(a => Array.isArray(a) && a.length === 1 && a[0] === pending.confirm)
    pending.entry.phase = approved ? "approved" : "rejected"
    pending.entry.approvedAt = approved ? now() : undefined
    pending.entry.expires = now() + TTL
    audit("question_after", { sessionID: pending.entry.sessionID, parentID, planId: pending.entry.planId.slice(0, 12), callID, approved })
  }
  function resume(parentID: string, sessionID: string, prompt: string) {
    const entry = get(sessionID)
    if (!entry || entry.parentID !== parentID) deny("PLAN_NOT_FOUND")
    entry.relay = undefined
    if (typeof prompt !== "string" || !prompt.startsWith(RELAY_HEADER + "\n")) { lock(entry); deny("RELAY_HEADER_MISMATCH") }
    let relay: Record<string, unknown>
    try { relay = JSON.parse(prompt.slice(RELAY_HEADER.length)) } catch { lock(entry); return deny("RELAY_JSON_INVALID") }
    if (!relay || typeof relay !== "object" || Array.isArray(relay)) { lock(entry); deny("RELAY_JSON_INVALID") }
    if (relay.decision !== "confirm") { lock(entry, relay.decision === "reject" ? "rejected" : "waiting"); return }
    if (entry.phase !== "approved" || relay.plan_id !== entry.planId || relay.target !== entry.plan.target
      || relay.account !== entry.plan.account || relay.auth_method !== entry.plan.auth_method || relay.ssh_ready !== entry.plan.ssh_ready
      || canonical(relay.connection) !== canonical(entry.plan.connection)
      || relay.credential_ref !== entry.plan.credential_ref || entry.inFlight || entry.records.length) { lock(entry); deny("APPROVAL_OR_RELAY_MISMATCH") }
    entry.phase = "executing"
    entry.relay = prompt
    audit("resume", { sessionID, parentID, planId: entry.planId.slice(0, 12), phase: entry.phase })
  }
  function message(sessionID: string, text: string, synthetic = false) {
    // A new user instruction in Xuanyuan also revokes any child approval or pending question.
    for (const child of entries.values()) if (child.parentID === sessionID) lock(child)
    const entry = get(sessionID)
    if (!entry) return
    if (!synthetic && entry.relay === text) { entry.relay = undefined; return }
    lock(entry)
  }
  function before(sessionID: string, callID: string, name: string, args: unknown) {
    const entry = get(sessionID)
    if (name === "skill") return deny("TOOL_NOT_ALLOWED")
    if (READ_TOOLS.has(name)) {
      if (sensitiveInventoryReference(args, entry?.plan.connection?.inventory)) deny("SENSITIVE_INVENTORY_READ", "Nuwa 只能引用现有 inventory，不能读取其中的凭据")
      return
    }
    if (name === "nuwa_plan" || name === "nuwa_record") return
    if (!entry) deny("PLAN_NOT_FOUND")
    if (!["executing", "recovering"].includes(entry.phase)) deny("PLAN_NOT_EXECUTING", `phase=${entry.phase}`)
    if (entry.inFlight) deny("STEP_ALREADY_RUNNING")
    const steps = entry.plan.steps.filter(s => (s.stage === "rollback") === (entry.phase === "recovering"))
    const step = steps[entry.phase === "recovering" ? entry.rollbackCursor : entry.cursor]
    if (!step) deny("STEP_NOT_FOUND")
    if (step.action.tool !== name) deny("ACTION_TOOL_MISMATCH", `expected=${step.action.tool}, actual=${name}`)
    if (canonical(step.action.args) !== canonical(args)) {
      const expectedKeys = Object.keys(step.action.args).sort().join(",")
      const actualKeys = args && typeof args === "object" && !Array.isArray(args) ? Object.keys(args).sort().join(",") : typeof args
      deny("ACTION_ARGS_MISMATCH", `step=${step.id}, expected_keys=${expectedKeys}, actual_keys=${actualKeys}, expected_hash=${digest(step.action.args)}, actual_hash=${digest(args)}`)
    }
    if (name === "bash" && forbiddenCommand((args as { command: string }).command)) deny("FORBIDDEN_COMMAND")
    entry.inFlight = { callID, step, startedAt: now() }
    audit("step_before", { sessionID, planId: entry.planId.slice(0, 12), callID, step: step.id, phase: entry.phase })
  }
  function after(sessionID: string, callID: string, output: string, metadata: Record<string, unknown>, error = false) {
    const entry = get(sessionID)
    if (!entry?.inFlight || entry.inFlight.callID !== callID) return
    const step = entry.inFlight.step
    const startedAt = entry.inFlight.startedAt
    entry.inFlight = undefined
    const exit = typeof metadata.exit === "number" ? metadata.exit : undefined
    const success = !error && (step.action.tool !== "bash" || exit === 0)
    entry.records.push({ step: step.id, tool: step.action.tool, args: step.action.args, output: output.slice(0, 20_000), exit, success,
      started_at: startedAt, finished_at: now() })
    audit("step_after", { sessionID, planId: entry.planId.slice(0, 12), callID, step: step.id, exit, success })
    // New user input/cancellation may have revoked authority while the tool was running.
    if (!["executing", "recovering"].includes(entry.phase)) return
    if (!success) {
      entry.failed = true
      // A rollback failure must not trigger retries or claim recovery succeeded.
      entry.phase = entry.plan.kind === "precheck" || step.stage === "rollback" || entry.plan.execution_policy?.rollback.mode === "manual" ? "finished" : "recovering"
    } else if (step.stage === "rollback") {
      entry.rollbackCursor++
      if (entry.rollbackCursor === entry.plan.steps.filter(s => s.stage === "rollback").length) entry.phase = "finished"
    } else {
      entry.cursor++
      if (entry.cursor === entry.plan.steps.filter(s => s.stage !== "rollback").length) entry.phase = "finished"
    }
  }
  function finishTurn(sessionID: string) {
    const entry = get(sessionID)
    if (entry && ["executing", "recovering", "approved"].includes(entry.phase)) lock(entry)
  }
  function interrupt(sessionID: string) {
    for (const entry of entries.values()) if (entry.sessionID === sessionID || entry.parentID === sessionID) lock(entry)
  }
  function toolError(sessionID: string, callID: string) {
    const pending = questions.get(`${sessionID}:${callID}`)
    if (pending) lock(pending.entry, "rejected")
  }
  function record(sessionID: string) {
    const entry = get(sessionID)
    if (!entry || entry.phase !== "finished" || entry.inFlight) return deny()
    return structuredClone({ plan_id: entry.planId, plan: entry.plan, records: entry.records,
      approval: { parent_session_id: entry.parentID, confirmed_at: entry.approvedAt },
      status: entry.plan.kind === "precheck" ? entry.failed ? "precheck_failed" : "precheck_completed" : entry.failed
        ? entry.plan.execution_policy?.rollback.mode === "manual" ? "manual_intervention_required"
          : entry.rollbackCursor === entry.plan.steps.filter(s => s.stage === "rollback").length ? "failed_rolled_back" : "failed_rollback_incomplete"
        : entry.plan.execution_policy?.verification.mode === "deferred" ? "executed_pending_verification" : "verified" }
    )
  }
  return { register, approvalPayload, questionBefore, questionAfter, resume, message, before, after, finishTurn, interrupt, toolError, record, forget,
    has: (id: string) => Boolean(get(id)),
    clear: () => { entries.clear(); questions.clear() },
  }
}
export type NuwaExecutionGate = ReturnType<typeof createNuwaExecutionGate>
