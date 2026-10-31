import type { AgentDefinition } from "../types"

/**
 * 女娲：修复方案 agent。仅作为 subagent 被 xuanyuan 委派，UI 主列表隐藏。
 * 确认由轩辕转交；实际操作另受 nuwa-execution-gate 的会话授权与计划约束。
 */
export const nuwa: AgentDefinition = {
  name: "nuwa",
  displayName: "女娲",
  description:
    "通用修复执行：接收诊断报告中的修复建议与命令，确认目标和授权后执行、验证并归档结果",
  mode: "subagent",
  hidden: true,
  promptFile: "nuwa.md",
  permission: {
    bash: "allow",
    edit: "allow",
    webfetch: "allow",
    question: "deny",
    external_directory: "allow",
    task: "deny",
    skill: "deny",
    nuwa_plan: "allow",
    nuwa_record: "allow",
    nuwa_approval: "deny",
  },
  color: "#27AE60",
}
