# 磁头退化修复建议与命令

本文件供磁盘诊断 Agent 使用。诊断 Skill 负责故障与命令的映射，Nuwa 直接消费诊断报告中的建议和命令，其执行规范统一在 Nuwa prompt 中。

## 命令集

唯一维护源为同目录 `repair_commands.json`，仅包含以下四种用户提供的操作。将脚本返回的 `repair_plan.actions` 连同原始诊断、前置条件和验证要求保留到报告中。

| 动作 | 命令模板 | 领域要求 |
|---|---|---|
| 重新挂载 | `umount {volume}`，`mount -t {fstype} -o {options} {volume} {mount_point}` | volume 是文件系统设备，可能为分区；保留原类型、选项与挂载点 |
| 待机/休眠 | `seachest_power --standbyImmediate -d {device}`，`seachest_power --sleepImmediate -d {device}` | device 是核对 SN 后的物理盘，已卸载、无使用者，工具/设备兼容且有恢复访问方法 |

这些是两个备选动作，不默认连续执行。没有完整可信参数时保留占位符并标记 `parameters_resolved=false`；不要填入示例设备名。多数磁头退化只输出备份换盘建议，不提供执行动作。少数退化且数据完整时输出备选动作。缺失指标不能当作正常。

在诊断报告中明确：目标服务器、硬盘 SN、物理盘与文件系统映射、挂载点/类型/选项、业务停用与备份条件。系统盘、RAID/LVM/multipath、使用中或映射不明的设备需人工处理，不能把物理盘直接当作文件系统设备挂载。

重新挂载须验证原挂载状态；待机/休眠后不能自动探测唤醒。两个电源命令不能证明 DEPOP 隔离已完成，也不能证明物理退化已修复。第一条命令失败时停止第二条；未提供额外重试、回滚、上电或复位命令。

## 报告交接

报告同时展示可读建议和 `repair_plan` 数据。包含根因、身份和指标证据、动作、命令、参数是否齐全、前置条件、风险、成功标准、失败处理及后续复检需求。Nuwa 将本次选定命令整理到通用 `nuwa_plan.steps`，仅补齐有依据的参数和远程执行封装；使用通用 `source` 关联原报告。

为使诊断侧能够复检，原 `repair_plan.diagnosis` 作为不透明上下文保留在登记计划的 `source.context.diagnosis`，`source.recommendation_id` 为原 `draft_id` 加选定动作 ID。Nuwa 不重新计算磁头规则。备份已完成可提供通用 external 证据，未提供安全回滚命令时声明 manual，健康复检声明 deferred；这些执行策略并非磁盘特例。

## 诊断侧复检

新日志到位后使用：

```text
python3 scripts/analyze_farm.py <仅含新采集日志的目录> --repair-result <Nuwa solution绝对路径> --collected-at <真实采集时间，含时区ISO> --json
```

脚本读取通用 Nuwa 执行证据及 source.context 中的原始诊断，要求命令成功、SN/头数一致、采集晚于执行结束，输出前后指标和 `repair_verification`。待机/休眠后先按人工恢复流程取得新日志，不能为复检自动增加唤醒操作。

`NO_HEAD_DEGRADATION_OBSERVED` 仅表示新数据未命中本规则；`DEGRADATION_PERSISTS` 表示仍退化；`REPLACEMENT_RECOMMENDED` 表示多数退化；`INSUFFICIENT_DATA` 表示证据不足。结果返回报告层，不由 Nuwa 重新诊断。
