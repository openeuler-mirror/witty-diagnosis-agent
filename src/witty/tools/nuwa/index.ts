import { constants } from "node:fs"
import { mkdir, lstat, open, realpath } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { tool, type ToolContext, type ToolDefinition } from "@opencode-ai/plugin"
import type { NuwaExecutionGate } from "../../guards/nuwa-execution-gate"

const archiveLocks = new Map<string, Promise<unknown>>()
export interface NuwaKnowledge {
  incident_id: string
  root_cause: string
  lessons_learned: string
  prevention: string
}

/** Fixed-location archive. The model cannot choose a destination or rewrite previous records. */
export async function archiveNuwaRecord(home: string, record: ReturnType<NuwaExecutionGate["record"]>, report: string, knowledge: NuwaKnowledge = {
  incident_id: record.plan_id, root_cause: record.plan.summary, lessons_learned: "", prevention: "",
}) {
  const key = await realpath(home)
  const previous = archiveLocks.get(key) ?? Promise.resolve()
  const pending = previous.catch(() => {}).then(() => writeArchive(key, record, report, knowledge))
  archiveLocks.set(key, pending)
  try { return await pending } finally { if (archiveLocks.get(key) === pending) archiveLocks.delete(key) }
}

async function writeArchive(home: string, record: ReturnType<NuwaExecutionGate["record"]>, report: string, knowledge: NuwaKnowledge) {
  let directory = await realpath(home)
  for (const name of [".witty-diagnosis-agent", "nuwa"]) {
    directory = path.join(directory, name)
    await mkdir(directory, { recursive: true })
    if (!(await lstat(directory)).isDirectory()) throw new Error("Nuwa archive directory must not be a symlink")
  }
  for (const name of ["solutions", "knowledge"]) {
    const child = path.join(directory, name)
    await mkdir(child, { recursive: true })
    if (!(await lstat(child)).isDirectory()) throw new Error("Nuwa archive directory must not be a symlink")
  }
  const solution = path.join(directory, "solutions", `${record.plan_id}_solution.md`)
  const content = `${report}\n\n## Execution evidence\n\n\`\`\`json\n${JSON.stringify({ ...record, knowledge }, null, 2)}\n\`\`\`\n`
  try {
    const handle = await open(solution, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    try { await handle.writeFile(content) } finally { await handle.close() }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    // Retry after knowledge append failure is safe only for the identical immutable report.
    const handle = await open(solution, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      if (!(await handle.stat()).isFile() || await handle.readFile("utf8") !== content) throw new Error("EEXIST: refusing to overwrite Nuwa solution")
    } finally { await handle.close() }
  }
  const knowledgePath = path.join(directory, "knowledge", "remediation_kb.yaml")
  const kb = await open(knowledgePath, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  try {
    const stat = await kb.stat()
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Nuwa knowledge archive must be a regular, unlinked file")
    const existing = await kb.readFile("utf8")
    const alreadyWritten = existing.split("\n").some(line => {
      try { return line.startsWith("- {") && JSON.parse(line.slice(2)).plan_id === record.plan_id } catch { return false }
    })
    // A JSON object is valid YAML flow syntax; one append avoids read/modify/write lost updates.
    if (!alreadyWritten) await kb.writeFile(`${existing && !existing.endsWith("\n") ? "\n" : ""}- ${JSON.stringify({
      ...knowledge, plan_id: record.plan_id, target: record.plan.target,
      fix_applied: record.records.filter(r => r.success && record.plan.steps.find(s => s.id === r.step)?.stage === "repair").map(r => r.step),
      commands_used: record.records.map(r => ({ step: r.step, tool: r.tool, args: r.args, risk: record.plan.steps.find(s => s.id === r.step)?.risk, exit: r.exit, success: r.success })),
      status: record.status, solution_path: solution, rollback_tested: record.status === "failed_rolled_back",
    })}\n`)
  } finally { await kb.close() }
  return { solution_path: solution, knowledge_path: knowledgePath, status: record.status }
}

export function createNuwaTools(options: {
  gate: NuwaExecutionGate
  owns: (agent: string) => boolean
  parentFor: (sessionID: string) => Promise<string | undefined>
  agentFor: (sessionID: string) => Promise<string | undefined>
  home?: string
}): Record<string, ToolDefinition> {
  async function check(context: ToolContext) {
    if (context.agent !== "nuwa" || !options.owns("nuwa")) throw new Error("This tool belongs to Witty Nuwa")
  }
  async function parentFor(sessionID: string) {
    const parentID = await options.parentFor(sessionID)
    if (!parentID || !options.owns("xuanyuan") || await options.agentFor(parentID) !== "xuanyuan") throw new Error("Nuwa must be delegated by Witty Xuanyuan")
    return parentID
  }
  return {
    nuwa_approval: tool({
      description: "Xuanyuan only: render the immutable Nuwa plan as structured user-facing approval JSON before asking the native confirmation question. The returned approval.commands field contains the commands separately; confirmation contains only the short question and choices. Pass approval_question exactly as returned by nuwa_plan. This displays information but does not authorize execution.",
      args: { approval_question: tool.schema.string().regex(/^NUWA_APPROVAL:[a-f0-9]{64}$/).describe("Exact approval_question returned by nuwa_plan") },
      async execute(args, context) {
        if (context.agent !== "xuanyuan" || !options.owns("xuanyuan")) throw new Error("This tool belongs to Witty Xuanyuan")
        return JSON.stringify(options.gate.approvalPayload(context.sessionID, args.approval_question))
      },
    }),
    nuwa_plan: tool({
      description: "Nuwa only: register an immutable plan before Xuanyuan confirmation. Reuse Ansible for remote operations: auth_method:ansible, connection:{inventory:absolute path,host:single inventory host,port:integer,become:boolean,become_user?:string}. Required: target,account,auth_method,ssh_ready,summary,steps:[{id,stage:backup/precheck/repair/verify/rollback,risk:LOW/MEDIUM/HIGH,explanation,success_criteria,action:{tool:bash/edit/write/apply_patch,args:{...exact native args...}}}]. Native bash args are {command,workdir?,timeout?}; timeout is milliseconds and description is not a bash arg. kind:precheck permits ssh_ready:false and only read-only bash precheck steps, without execution_policy or repair steps; completion never authorizes repair. kind:repair (default) requires ssh_ready:true and backup,repair,verify,rollback unless execution_policy declares backup:{mode:steps|external|not_required,evidence for external or reason for not_required},rollback:{mode:steps|manual,reason for manual},verification:{mode:steps|deferred,reason for deferred}. Optional source:{report,recommendation_id,context} preserves diagnostic metadata and precheck archive references. Legacy auth_method:ssh-key/credential-ref/existing-session remains compatible; credential-ref requires credential_ref. No secrets or unresolved parameters. Ansible context is bound to approval; actual commands must use that inventory and exactly one matching target. Never read inventory contents.",
      args: { plan_json: tool.schema.string().max(40_000).describe("Complete JSON plan; no Markdown fences") },
      async execute(args, context) {
        await check(context)
        const parentID = await parentFor(context.sessionID)
        const registration = options.gate.register(context.sessionID, parentID, JSON.parse(args.plan_json))
        // Nuwa already supplied the immutable plan. Do not echo the full JSON back into
        // the conversation; Xuanyuan renders the safe projection through nuwa_approval.
        return JSON.stringify({
          plan_id: registration.plan_id,
          approval_question: registration.approval_question,
          step_count: registration.plan.steps.length,
          highest_risk: registration.plan.steps.some(step => step.risk === "HIGH") ? "HIGH"
            : registration.plan.steps.some(step => step.risk === "MEDIUM") ? "MEDIUM" : "LOW",
        })
      },
    }),
    nuwa_record: tool({
      description: "Nuwa only: archive finished execution evidence, including precheck_completed/precheck_failed (not repair outcomes), verified, pending verification or stopped/manual outcomes. Archive prechecks before registering a separate repair plan with fresh approval. Report actual results, source diagnosis, evidence, recovery status, lessons and prevention; omit secrets. Repeat calls cannot overwrite a solution.",
      args: {
        report: tool.schema.string().min(1).describe("Final Markdown remediation report, without secrets"),
        knowledge: tool.schema.object({
          incident_id: tool.schema.string().min(1), root_cause: tool.schema.string().min(1),
          lessons_learned: tool.schema.string().min(1), prevention: tool.schema.string().min(1),
        }).describe("Incident knowledge; commands, outcome and rollback evidence are recorded by runtime, not supplied by the model"),
      },
      async execute(args, context) {
        await check(context)
        const result = await archiveNuwaRecord(options.home ?? os.homedir(), options.gate.record(context.sessionID), args.report, args.knowledge)
        options.gate.forget(context.sessionID)
        return JSON.stringify(result)
      },
    }),
  }
}
