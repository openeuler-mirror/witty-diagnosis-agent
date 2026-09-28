# Witty Diagnosis Agent

English | [简体中文](./README.md)

<div align="center">
  <img src="docs/assets/witty-diagnosis-agent_logo.png" alt="Witty Diagnosis agent Logo" width="600" />
</div>

witty-diagnosis-agent is an AI-powered fault diagnosis agent built on the hypothetico-deductive method and a multi-agent collaboration architecture, delivering fully automated, minute-level, code-line-level fault diagnosis.

- **Full-stack concurrent diagnosis**: Runs multi-path parallel troubleshooting across the system, kernel, and hardware, breaking through the efficiency bottleneck of traditional linear troubleshooting.
- **Expert experience encapsulation**: Comes with built-in diagnostic skills for multiple scenarios and a rich fault pattern library, consolidating expert-level troubleshooting approaches for precise root cause tracing.
- **End-to-end closed-loop self-healing**: Covers the complete chain from "symptom analysis, root cause delimitation, report generation, to repair execution", providing one-stop automated O&M.
- **Strict security control**: The diagnosis and troubleshooting phase is read-only. Operation permissions are granted on demand only during the repair phase, and all changes require user approval and confirmation.

### Architecture and Core Capabilities

witty-diagnosis-agent adopts a four-layer decoupled architecture of "Agent-Skill-Tool-Knowledge", offering high flexibility and extensibility.

<div align="center">
  <img src="docs/assets/architecture-en.PNG" alt="Diagnosis Agent architecture" width="640" />
</div>

#### 1. Multi-agent Collaboration (Agent Layer)

A pipeline-based mechanism automates the diagnosis process:

- **Xuan agent (controller)**: Schedules other agents to collaboratively complete fault diagnosis.
- **Shennong agent (retrieval)**: Retrieves historical cases to provide reference for Fuxi agent's planning.
- **Fuxi agent (planner)**: Generates a structured troubleshooting plan based on the observed symptom.
- **Dayu agent (orchestration and scheduling)**: Parses the plan and concurrently dispatches tasks to execution nodes.
- **Kuafu agent (execution)**: Loads dedicated skills to dive into nodes, collecting metrics and performing inference.
- **Baize agent (root cause analysis)**: Consolidates the evidence chain and produces the final root cause report.
- **Nuwa agent (self-healing)**: Automatically generates and executes repairs based on security rules.

#### 2. Expert Experience Consolidation (Skill & Knowledge Layer)

- **Skill layer**: Encapsulates expert troubleshooting processes into reusable diagnostic skills (for example, OOM and deadlock troubleshooting).
- **Knowledge base**: Built-in openEuler-specific fault patterns and causality rules that continuously self-evolve.

#### 3. Core Diagnostic Capabilities

Deeply integrated with openEuler OS features, with support for:

- **User-space diagnosis**: Diagnoses process/service-level logical anomalies such as process core dumps, file descriptor leaks, system call anomalies, IPC/resource exhaustion, Unix sockets/pipes, containers (Docker), time synchronization, and security authentication.
- **Kernel-level diagnosis**: Automatically parses VMCore to precisely trace kernel crash/panic call stacks; covers kernel subsystem faults including OOM, CPU scheduling, file systems (ext4/XFS/OverlayFS), swap thrashing, and block device I/O and network protocol stack.
- **Hardware-level diagnosis**: Based on iBMC out-of-band logs and OS information collection, locates physical faults on components such as CPUs/memory/drives/GPUs/NPUs/NICs/power supply (ECC/MCE, bad sectors, device drop-off, unstable links, power supply anomalies, etc.), and provides drive health prediction and GRUB boot chain fault diagnosis.

> 💡 For detailed diagnostic capabilities, see [Features](docs/reference/features.md).

---

### Quick Start

#### Environment Requirements

- Framework dependencies: [OpenCode](https://opencode.ai/) (Node.js ≥ 20.0.0) or [xiaoO](https://gitcode.com/openeuler/xiaoO/) (Rust toolchain and Cargo required) has been installed.
- Tool dependencies: [Ansible](https://docs.ansible.com/ansible/latest/installation_guide/) has been installed. (`ansible` command must be available in the system `PATH`. You can verify the installation in advance with `ansible --version`.)

> ⚠️ **Note**: Before running `witty-diagnosis-agent install`, ensure that Ansible has been installed and configured locally. Otherwise, the installer will terminate immediately.

#### Installation and Configuration

witty-diagnosis-agent supports **online installation**, **source code installation**, and **RPM package installation**. Choose the installation method that best suits your network environment and system type.

##### Method 1: Online Installation (Recommended)

```bash
npm install -g witty-diagnosis-agent@latest
witty-diagnosis-agent install
```

##### Method 2: One-Click Installation from Source Code

If you have already cloned the repository, use the one-click installation script to automatically complete environment checks, dependency installation, project build, and plugin configuration:

```shell
git clone https://atomgit.com/openeuler/witty-diagnosis-agent.git
cd witty-diagnosis-agent
bash install.sh
```

##### Method 3: One-Click Installation from an Offline Package (Offline Environments)

If you have already downloaded the source package, use the one-click installation script to automatically complete environment checks, dependency installation, project build, and plugin configuration. Taking the `witty-diagnosis-agent-v0.6.0-beta.tar.gz` package as an example:

```shell
tar -xzvf witty-diagnosis-agent-v0.6.0-beta.tar.gz
cd witty-diagnosis-agent-v0.6.0-beta
bash install.sh
```

##### Method 4: RPM Package Installation (RPM-based Distributions such as openEuler)

Suitable for batch deployment on multiple machines, or for scenarios where you want the system package manager to uniformly manage installation and uninstallation. Installation consists of two steps: **package installation** (run once as `root`) and **registration** (run once for each user).

```bash
# Step 1: Install the package (root)
sudo dnf install -y witty-diagnosis-agent-0.10.0-2.beta.noarch.rpm

# Step 2: Register with the personal configuration (regular user, do NOT use sudo)
# The host framework is automatically detected; you can also explicitly specify it with --target opencode|xiaoo|both
witty-diagnosis-agent install

# Verification
witty-diagnosis-agent doctor
```

> ⚠️ For Step 2, **do NOT use sudo**. This command writes to `~/.config/opencode/`. Using `sudo` will write the configuration to the root user's home directory, preventing regular users from using it.

The package is `noarch`, common to both x86_64 and aarch64. All runtime dependencies are inlined into the artifact, so no npm dependencies need to be installed on the target machine..

To build the RPM package yourself (requires a Linux build machine):

```bash
bash packaging/build-rpm.sh
```

The artifacts are output to `rpm-out/` in the project. For complete documentation on packaging, offline builds, upgrade/uninstallation, and troubleshooting, see **[packaging/README.md](/README.md)**.

---

### How to Use

#### Starting with the OpenCode Framework

1. Start OpenCode.

2. Complete the model configuration:
   - Step 1: Run the `/model` command to open the model configuration panel.
   - Step 2: Press **Ctrl+A** to select the model provider, then paste and fill in the API key provided by the model service provider.
   - Step 3: Select the model corresponding to the target provider from the list.

3. Run the `/agents` command and select the `Xuanyuan` agent.
   
   ![Select the Xuanyuan agent](docs/assets/select_xuanyuan.png)

4. Enter the fault description. Example:
   
   ```shell
   Diagnose the most recent drive fault before 14:31 on 2026-03-05. Log path: /tmp/logs
   ```

5. The system automatically executes the **intelligent diagnosis** process.

6. After diagnosis is complete, the system generates diagnosis analysis reports in both [HTML](docs/reference/reports/hard_disk_fault_diagnosis_report.html) and [Markdown](docs/reference/reports/hard_disk_fault_diagnosis_report.md) formats, and displays the full report content on the interface.

For more operational details, see the [User Manual](docs/guide/MANUAL.md).

#### Starting with the xiaoO Framework

1. Start xiaoO.

2. Press the **Tab** key to switch to the `Xuanyuan` agent.
   
   ![Select the Xuanyuan agent](docs/assets/xiaoO_select_xuanyuan.png)

3. Enter the fault description. Example:
   
   ```shell
   Diagnose the most recent drive fault before 14:31 on 2026-03-05. Log path: /tmp/logs
   ```

4. The system automatically executes the **intelligent diagnosis** process.

5. After diagnosis is complete, the system generates diagnosis analysis reports in both [HTML](docs/reference/reports/hard_disk_fault_diagnosis_report.html) and [Markdown](docs/reference/reports/hard_disk_fault_diagnosis_report.md) formats, and displays the full report content on the interface.

---

### Process Core Dump Diagnosis Example

This section uses a WSL2 Ubuntu system as an example to demonstrate how to use witty-diagnosis-agent to analyze a process core dump file. This example is intended only to demonstrate the analysis process and report output of witty-diagnosis-agent. Because the example code is very simple (a null pointer dereference), native OpenCode or any debugger can also locate the root cause directly. For more complex production faults, the systematic troubleshooting capabilities of witty-diagnosis-agent will show greater advantages.

#### 1. Modifying System Configuration to Obtain a Process Core Dump File

By default, Linux systems may disable the process core dump feature. Perform the following steps as the `root` user to enable it:

```bash
# View the current core dump configuration (0 means disabled)
ulimit -c

# Temporarily enable core dump (no file size limit)
ulimit -c unlimited

# Enable permanently: append to the end of /etc/security/limits.conf
echo "* soft core unlimited" >> /etc/security/limits.conf
echo "* hard core unlimited" >> /etc/security/limits.conf

# Stop apport (otherwise it will intercept and consume the core files)
sudo service apport stop
sudo systemctl disable apport

# Set the storage path and naming format of core dump files (current directory)
sudo sysctl -w kernel.core_pattern=core.%e.%p

# Verify the configuration
ulimit -c
cat /proc/sys/kernel/core_pattern
```

> **Note**: `%e` indicates the process name, and `%p` indicates the process ID (PID). Core files will be saved in the current working directory.

#### 2. Developing the Sample C Code That Produces a Core Dump

1) Create a `crash_demo.c` file:

   ```c
   #include <stdio.h>
   #include <stdlib.h>

   void trigger_segfault() {
      int *ptr = NULL;
      *ptr = 42;
   }

   int main() {
      printf("Starting crash demo...\n");
      trigger_segfault();
      return 0;
   }
   ```

2) Install the compiler and GDB:

   ```bash
   sudo apt update && sudo apt install -y gcc gdb
   ```

3) Compile (disable optimization, enable debug symbols):

   ```bash
   gcc -g -O0 -o crash_demo crash_demo.c
   ```

4) Run:

   ```bash
   ./crash_demo
   ```

5) After execution, a segmentation fault is triggered and a core dump file is generated:

   ```text
   Starting crash demo...
   Segmentation fault (core dumped)
   ```

6) View the generated core file:

   ```bash
   ls -la ./core.*
   ```

#### 3. Starting OpenCode in WSL and Using witty-diagnosis-agent for Analysis

1) Start OpenCode:

   ```bash
   opencode
   ```

2) Run the `/agents` command and select the `Xuanyuan` agent.

3) Enter the fault description:

   ```
   Analyze the root cause of the core file in the /tmp/test directory.
   ```

> **Tip**: Replace `/tmp/test` with the actual directory path where the sample C code resides.

4) The system automatically executes the intelligent diagnosis process, analyzes the cause of the process crash, and outputs a diagnosis report.

---

### Drive Fault Diagnosis Example

#### 1. Environment Preparation

1. Download the test case log `logs.zip` (URL: https://pan.baidu.com/s/1-VlfKy5sx7LR-_tXkJ1G1A?pwd=bykf, extraction code: bykf).
2. Copy `logs.zip` to the `/tmp` directory and decompress it.

#### 2. Using witty-diagnosis-agent for Analysis

1) Start OpenCode:

   ```bash
   opencode
   ```

2) Run the `/agents` command and select the `Xuanyuan` agent.

3) Enter the fault description:

   ```
   Diagnose the most recent drive fault before 14:31 on 2026-03-05. Log path: /tmp/logs
   ```

4) The system automatically executes the intelligent diagnosis process, analyzes the cause of the drive fault, and outputs a diagnosis report.

---

### Flame Graph Performance Analysis Example

This section demonstrates how to use witty-diagnosis-agent to troubleshoot performance bottlenecks. After importing perf script sampling data, the platform automatically generates a flame graph and pinpoints CPU hotspot functions.

#### 1. Starting the Analysis in OpenCode

1) Start OpenCode:

   ```bash
   opencode
   ```

2) Run the `/agents` command and select the `Xuanyuan` agent.

3) Enter the fault description:

   ```
   Troubleshoot the root cause of the performance bottleneck based on the sampling data in /tmp/perf-vertx-stacks-01.txt.
   ```

> **Tip**: Replace the path as needed. The preset test sample path is `test/lamegraph-analysis/data/perf-vertx-stacks-01.txt`.

#### 2. Automatically Executing the Analysis Process

The system automatically completes the following analysis steps:

1) **Data conversion**: Converts the `perf script` format to the collapsed stack format.
2) **Hot spot analysis**: Pinpoints CPU hotsopt functions and call chains.
3) **Pattern matching**: Detects common performance anti-patterns (for example, lock contention, GC overhead, regex backtracking).
4) **Attribution analysis**: Correlates system resources with business logic.
5) **Report generation**: Outputs an interactive HTML flame graph report and a Markdown report.

#### 3. Example Analysis Result

After the analysis is complete, the system generates an interactive HTML flame graph that visually shows the hot call stacks.

The higher the flame, the more CPU time the function consumes. You can quickly pinpoint bottleneck functions with the flame graph.

**Features of the HTML Flame Graph Report**:

- **Root cause analysis**: A root cause summary of key performance issues at the top helps you quickly identify performance bottlenecks.
- **List of key performance bottlenecks**: Lists all identified key performance bottlenecks, each including the fault description, call stack, CPU utilization, and sample count.
- **Interactive drill-down**: Click a key finding card to automatically locate and highlight the corresponding call stack in the flame graph for easy verification and in-depth analysis.
- **Markdown report**: An analysis report in Markdown format is also generated for archiving and sharing.

💡 See the [HTML Flame Graph Report](test/flamegraph-analysis/reports/Vert.x应用火焰图分析报告.html).

---

### How to Contribute

#### Community Contribution

We sincerely welcome new contributors to join the project and will provide comprehensive guidance and assistance to newcomers. Before contributing code, please sign the [CLA](https://clasign.osinfra.cn/sign/6983225bdcbb19710248ccf0), then refer to the [code contribution guide](https://www.openeuler.org/en/community/contribution/detail#_4-2-comtribute-code) to submit your code contributions.

#### Issue Discussion

If you have any questions, suggestions, or topics you would like to discuss, please contact us through the following channels:

- Submit an [issue](https://atomgit.com/openeuler/witty-diagnosis-agent/issues)
- Send an email to <intelligence@openeuler.org>

---

### License

This project is open-sourced under the **Mulan Permissive Software License, Version 2 (Mulan PSL v2)**. For details, see the [LICENSE](./LICENSE) file in the project root directory.
