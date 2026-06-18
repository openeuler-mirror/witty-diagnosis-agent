![Witty Diagnosis Agent Logo](docs/assets/witty-diagnosis-agent_logo.png)

Based on the "hypothetical-deductive" troubleshooting paradigm and multi-agent collaborative architecture, Witty intelligent diagnosis agent provides minute-level, line-of-code automatic fault diagnosis capabilities.

- **Full-stack concurrent diagnosis**: Supports parallel multipathing check across systems, kernels, and hardware, breaking the efficiency bottleneck of traditional linear check.
- **Expert experience encapsulation**: Features an extensive fault-pattern library and multi-scenario diagnostic skills that embed expert-level troubleshooting logic to instantly pinpoint root causes.
- **End-to-end automated recovery**: Provides a comprehensive, one-stop AIOps workflow that seamlessly integrates symptom analysis, root-cause demarcation, automated reporting, and remediation.
- **Strict security control**: Allows read-only during diagnostics with elevated permissions granted on-demand only during remediation, ensuring all changes require explicit user approval.

### Architecture and Core Capabilities

The Witty intelligent diagnosis agent adopts the "Agent-Skill-Tool-Knowledge" four-layer decoupling architecture, which features high flexibility and scalability.

![Diagnosis Agent architecture](docs/assets/architecture.png)

#### 1. Multi-agent collaboration (agent)

Automated diagnosis with pipelined mechanism:

- **Fuxi Agent (planning)**: Generates a structured check plan based on symptoms.
- **Dayu Agent (scheduling)**: Parses plans and concurrently schedules plans to execution nodes.
- **Kuafu Agent (execution)**: Loads dedicated skills and drills metrics and infers into nodes.
- **Baize Agent (integration)**: Summarizes the evidence chain and outputs the final root cause report.
- **Nuwa Agent (self-healing)**: Automatically executes repair based on security rules.

#### 2. Expert experience accumulation (skill & knowledge)

- **Skill**: Packages expert troubleshooting workflows into reusable diagnostic skills (for example, OOM and deadlock investigation).
- **Knowledge base**: Provides built-in openEuler-specific fault modes and causal rules rules for continuous self-evolution.

#### 3. Core diagnosis scenarios

The openEuler operating system supports the following features:

- **Kernel-level diagnosis**: Automatically collects and parses VMCores and accurately traces the call stacks for system crashes (Crash/Panic).
- **System-level diagnosis**: Provides multi-dimensional correlation analysis for resource bottlenecks, such as disk I/O, network packet loss, and memory fragments.
- **Process-level diagnosis**: Deeply diagnoses process deadlocks, zombie processes, and service timeouts.

> 💡More OS-based full-stack (Hardware layer - > Kernel layer - > System service layer) diagnostic capabilities continue to evolve...

### Quick Start

#### Environmental Requirements

- Running environment: Node.js (>=18.0.0)
- Dependent tool: [OpenCode](https://opencode.ai/)
- Dependent tool: [Ansible](https://docs.ansible.com/ansible/latest/installation_guide/) (The `ansible` command must be available in the system `PATH`. You can verify the installation by using `ansible --version`.)

> ⚠️ Note: Ensure Ansible is installed and configured locally before running `witty-diagnosis-agent install`, or the installer will immediately terminate.

#### Installation and Configuration

The Witty intelligent diagnosis agent supports online installation and source code installation. Select a proper installation mode based on your network environment.

##### Method 1: Online installation (recommended)

```bash
npm install -g witty-diagnosis-agent@latest
witty-diagnosis-agent install
```

##### Method 2: One-click source code installation

If you have cloned the repository, you can use the one-click installation script to automatically complete environment check, dependency installation, project building, and plugin configuration.

```bash
git clone https://atomgit.com/openeuler/witty-diagnosis-agent.git
cd witty-diagnosis-agent
bash install.sh
```

### Usage

1. Start OpenCode.
2. Run the following command on the terminal:
    
    ```bash
    auto-diag Fault issue description
    ```
    
    **Note**: Currently, offline analysis is supported. You need to specify the **telemetry data**/**log storage** path in the fault description.
    
    Example:
    
    ```bash
    auto-diag "Diagnose the most recent disk failure prior to 2026-03-05 14:31 using the logs located at /tmp/diskfault/logs."
    ```
    
    ![wittywork](docs/assets/wittywork.png)
3. The system automatically executes the intelligent diagnosis process.
4. After the diagnosis is complete, view the complete diagnosis report according to the path of the report output by the terminal.
    
    ![Diagnosis report](docs/assets/diagnosis_report.png)

### Contribution

#### Community Contributions

We sincerely welcome new contributors to the project and will provide comprehensive guidance and assistance to new contributors. Please sign [CLA](https://clasign.osinfra.cn/sign/6983225bdcbb19710248ccf0) before contributing and refer to [Code contribution guidelines](https://www.openeuler.org/en/community/contribution/detail#_4-2-Contribute-Code) to submit the code.

#### Problem Discussion

If you have any questions, suggestions, or discussions, please contact us in the following ways:

- Submit an [issue](https://atomgit.com/openeuler/witty-diagnosis-agent/issues).
- Send an email to [intelligence@openeuler.org](mailto:intelligence@openeuler.org).

### License

Portions of this project are modified from `oh-my-openagent` and licensed under the **Sustainable Use License Version 1.0**, while all other original code and contributions are governed by the terms specified in the final release version; please refer to the root [LICENSE](https://www.google.com/search?q=./LICENSE) file for complete details.
