"""Pure head-rule assessment and report handoff; never executes commands."""
import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path


def reading(values, index):
    value = values[index] if index < len(values) else None
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0 else None


def assess_model(model):
    count = model.get("heads", 0)
    heads, bad, unknown = [], [], []
    for index in range(count):
        velocity = reading(model.get("h_velobs", []), index)
        threshold = reading(model.get("h_dos_thresh", []), index)
        refresh = reading(model.get("h_dos_refresh", []), index)
        heads.append({"id": index, "velocity_observer": velocity,
                      "dos_write_count_threshold": threshold, "dos_write_refresh_count": refresh})
        if (velocity is not None and velocity > 200) or (threshold is not None and threshold > 0 and refresh is not None and refresh > 1000 * threshold):
            bad.append(index)
        elif velocity is None or threshold is None or (threshold > 0 and refresh is None):
            unknown.append(index)
    ratio = len(bad) / count if count else None
    status = "DAMAGED" if ratio is not None and ratio >= .5 else "INSUFFICIENT_DATA" if unknown or not count else "DEGRADED" if bad else "NO_HEAD_DEGRADATION"
    return {"heads": heads, "degraded_heads": bad, "unknown_heads": unknown,
            "degraded_head_ratio": ratio, "status": status}


def build_repair_plan(model, evidence):
    assessment = assess_model(model)
    status = assessment["status"]
    diagnosis = {"disk_sn": model.get("sn"), "total_head_count": model.get("heads", 0),
                 "heads": assessment.pop("heads"), "evidence": str(evidence)}
    catalog_path = Path(__file__).resolve().parents[1] / "references" / "repair_commands.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    requirements = {
        "REMOUNT": {
            "preconditions": ["按 SN 核对实际物理盘及文件系统设备（可能为分区），确认挂载点、文件系统类型与原挂载选项",
                              "确认备份与维护窗口、业务已停用；系统盘、RAID/LVM/multipath、占用或映射不明时转人工处理"],
            "success_criteria": "命令成功且原文件系统挂载状态恢复；健康变化仍需新 FARM 日志复检",
        },
        "POWER_STANDBY_SLEEP": {
            "preconditions": ["按 SN 核对物理盘，确认已卸载且无使用者",
                              "确认工具和设备支持相应命令、备份与维护窗口，并具备人工恢复访问的方法"],
            "success_criteria": "仅确认待机/休眠命令完成，状态需人工确认；不立即探测唤醒，不宣称 DEPOP 完成",
        },
    }
    actions = [{"id": action, "commands": catalog[action], "parameters_resolved": False,
                "risk": "HIGH", "backup_required": True, **requirements[action],
                "on_failure": "停止后续命令，人工处理，不自动重试或追加操作",
                "rollback": {"mode": "manual", "reason": "未提供可安全自动执行的回滚命令"},
                "verification": {"mode": "deferred", "reason": requirements[action]["success_criteria"]}}
               for action in ("REMOUNT", "POWER_STANDBY_SLEEP")] if status == "DEGRADED" else []
    return {"schema_version": "1.1", "draft_id": hashlib.sha256(json.dumps(diagnosis, sort_keys=True).encode()).hexdigest(),
            "source_skill": {"name": "offline-disk-fault-diagnosis", "version": catalog["version"]},
            "diagnosis": diagnosis, "assessment": assessment,
            "root_cause": {"DAMAGED": "多数磁头/磁头组件退化", "DEGRADED": "少数磁头/磁头组件退化",
                           "INSUFFICIENT_DATA": "磁头退化证据不足", "NO_HEAD_DEGRADATION": "未发现磁头退化"}[status],
            "status": "PLAN_DRAFT", "executable": False,
            "eligible_for_planning": status == "DEGRADED" and bool(model.get("sn")),
            "recommendation": "REPLACE_DISK" if status == "DAMAGED" else "SELECT_ONE_ACTION" if actions else "NO_EXECUTION",
            "risk_level": "HIGH" if actions else None, "requires_confirmation": bool(actions),
            "actions": actions, "verification": "重新挂载验证挂载状态；休眠后人工确认；新采集 FARM 后再判定健康，命令成功不等于物理修复或 DEPOP 完成"}


def verify_repair(model, evidence, execution, collected_at):
    """Compare newly captured FARM with immutable Nuwa evidence; never infer DEPOP."""
    captured = datetime.fromisoformat(collected_at.replace("Z", "+00:00"))
    if captured.tzinfo is None or captured > datetime.now(timezone.utc):
        raise ValueError("复检采集时间必须包含时区且不能在未来")
    plan = execution["plan"]
    source = plan["source"]
    before = source["context"]["diagnosis"]
    if not source.get("report") or not source.get("recommendation_id") or not execution.get("plan_id"):
        raise ValueError("修复结果缺少 Nuwa 计划及原始诊断关联")
    if execution.get("status") not in ("verified", "executed_pending_verification"):
        raise ValueError("执行失败或状态未知，须先人工核对后另行复检")
    if model.get("sn") != before["disk_sn"]:
        raise ValueError("复检磁盘 SN 与执行对象不一致")
    records = execution.get("records", [])
    forward = [s for s in plan["steps"] if s["stage"] != "rollback"]
    if (not forward or not any(s["stage"] == "repair" for s in forward)
            or [r.get("step") for r in records] != [s["id"] for s in forward]
            or any(r.get("success") is not True or r.get("exit") != 0 or not r.get("finished_at") for r in records)):
        raise ValueError("缺少完整命令执行证据")
    # The generic Nuwa execution gate records epoch milliseconds.
    if captured.timestamp() * 1000 <= max(r["finished_at"] for r in records):
        raise ValueError("复检必须使用执行结束后新采集的 FARM，不能复用旧日志")
    after = assess_model(model)
    if before["total_head_count"] != model.get("heads"):
        raise ValueError("磁头总数变化，无法按原分母比较；须人工核对")
    ordered = sorted(before["heads"], key=lambda h: h["id"])
    prior = assess_model({"heads": before["total_head_count"],
                          "h_velobs": [h["velocity_observer"] for h in ordered],
                          "h_dos_thresh": [h["dos_write_count_threshold"] for h in ordered],
                          "h_dos_refresh": [h["dos_write_refresh_count"] for h in ordered]})
    status = {"DAMAGED": "REPLACEMENT_RECOMMENDED", "DEGRADED": "DEGRADATION_PERSISTS",
              "INSUFFICIENT_DATA": "INSUFFICIENT_DATA", "NO_HEAD_DEGRADATION": "NO_HEAD_DEGRADATION_OBSERVED"}[after["status"]]
    return {"plan_id": execution["plan_id"], "disk_sn": model["sn"], "collected_at": collected_at,
            "evidence": str(evidence), "status": status, "before": prior, "after": after,
            "note": "仅反映新采集指标的规则复检，不证明物理退化逆转或 DEPOP 完成"}
