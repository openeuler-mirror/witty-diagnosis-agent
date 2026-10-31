import assert from "node:assert/strict"
import { after, before, test, type TestContext } from "node:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { PluginInput } from "@opencode-ai/plugin"
import { createWittyHooks } from "../../src/witty/plugin"
import { buildAgentConfig } from "../../src/witty/agents/registry"
import { AGENT_DEFINITIONS, OPTIONAL_AGENT_DEFINITIONS } from "../../src/witty/agents/definitions"
import { languageLockDirective } from "../../src/witty/shared/language-lock"

type Language = "zh" | "en"
type Session = {
  agent?: string
  parentID?: string
  history?: Array<{ role: string; agent?: string; summary?: boolean }>
}

const originalHome = process.env.HOME
let temporaryHome: string
before(async () => {
  temporaryHome = await fs.mkdtemp(path.join(os.tmpdir(), "witty-language-home-"))
  process.env.HOME = temporaryHome
  await fs.mkdir(path.join(temporaryHome, ".config/opencode"), { recursive: true })
  await fs.writeFile(path.join(temporaryHome, ".config/opencode/witty-diagnosis-agent.json"),
    JSON.stringify({ output_language: "en" }))
})
after(async () => {
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  await fs.rm(temporaryHome, { recursive: true, force: true })
})

async function fixture(t: TestContext, language?: Language, sessions: Record<string, Session> = {}, occupied = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "witty-language-"))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, ".opencode"))
  await fs.mkdir(path.join(root, "skills"))
  const configPath = path.join(root, ".opencode/witty-diagnosis-agent.json")
  const config = { output_language: language, skills_dir: path.join(root, "skills"), guards: { compaction_preserve: false } }
  await fs.writeFile(configPath, JSON.stringify(config))
  let fail = false
  let reads = 0
  const client = { session: {
    messages: async ({ path: p, query }: { path: { id: string }; query?: { limit?: number } }) => {
      reads++
      if (fail) throw new Error("session API unavailable")
      const session = sessions[p.id]
      return { data: (session?.history ?? (session?.agent ? [{ role: "user", agent: session.agent }] : []))
        .slice(-(query?.limit ?? Infinity)).map(info => ({ info, parts: [] })) }
    },
    get: async ({ path: p }: { path: { id: string } }) => ({ data: sessions[p.id] }),
  } }
  const load = async () => {
    const hooks = await createWittyHooks({ directory: root, client, project: {}, worktree: root } as unknown as PluginInput)
    t.after(() => hooks.dispose?.())
    const target = occupied ? { agent: { xuanyuan: { prompt: "Third-party agent" } } } : {}
    await hooks.config!(target)
    return hooks
  }
  const hooks = await load()
  return {
    hooks, load, sessions, reads: () => reads, fail: (value: boolean) => { fail = value },
    changeLanguage: (next: Language) => fs.writeFile(configPath, JSON.stringify({ ...config, output_language: next })),
    transform: async (id?: string, activeHooks = hooks) => {
      const output = { system: ["Existing system instructions"] }
      await activeHooks["experimental.chat.system.transform"]!({ sessionID: id, model: {} as never }, output)
      return output.system
    },
  }
}

for (const language of ["zh", "en"] as const) {
  test(`${language}: every registered prompt shares the language rule`, () => {
    for (const definition of [...AGENT_DEFINITIONS, ...OPTIONAL_AGENT_DEFINITIONS]) {
      const config = buildAgentConfig(definition, undefined, { language, projectDir: "/tmp/project", reportDir: "/tmp/report" })
      assert.ok(config.prompt?.startsWith(languageLockDirective(language)), definition.name)
      assert.match(config.prompt!, /reasoning\/thinking/i)
      assert.doesNotMatch(config.prompt!, /\{\{[A-Z_]+\}\}/)
      if (language === "en") assert.doesNotMatch(config.prompt!, /必须使用简体中文|使用简体中文作答/)
    }
  })

  test(`${language}: first request resolves persisted agents and nested general without chat hooks`, async t => {
    const f = await fixture(t, language, {
      root: { agent: "xuanyuan" }, child: { agent: "fuxi", parentID: "root" },
      general: { agent: "general", parentID: "child" }, nested: { agent: "general", parentID: "general" },
      empty: { parentID: "nested" },
    })
    for (const id of Object.keys(f.sessions)) {
      assert.deepEqual(await f.transform(id), ["Existing system instructions", languageLockDirective(language)], id)
    }
  })

  test(`${language}: compaction retains the language even with snapshot preservation disabled`, async t => {
    const f = await fixture(t, language, {
      root: { history: [{ role: "user", agent: "xuanyuan" }, { role: "assistant", agent: "compaction", summary: true }] },
      general: { agent: "general", parentID: "root" }, unrelated: { agent: "build" },
    })
    for (const id of ["root", "general"]) {
      const output = { context: ["Existing compact context"], prompt: "Custom compact prompt" }
      await f.hooks["experimental.session.compacting"]!({ sessionID: id }, output)
      assert.deepEqual(output.context, ["Existing compact context", languageLockDirective(language)])
      assert.equal(output.prompt, "Custom compact prompt")
      assert.equal((await f.transform(id)).at(-1), languageLockDirective(language))
    }
    const output = { context: [] as string[] }
    await f.hooks["experimental.session.compacting"]!({ sessionID: "unrelated" }, output)
    assert.deepEqual(output.context, [])
  })
}

test("user config supplies the default language; project config overrides it", async t => {
  const inherited = await fixture(t, undefined, { root: { agent: "xuanyuan" } })
  assert.equal((await inherited.transform("root")).at(-1), languageLockDirective("en"))
  const overridden = await fixture(t, "zh", { root: { agent: "xuanyuan" } })
  assert.equal((await overridden.transform("root")).at(-1), languageLockDirective("zh"))
})

test("reloading configuration applies the new language to resumed sessions without changing history", async t => {
  const f = await fixture(t, "zh", { root: { agent: "xuanyuan" }, child: { agent: "general", parentID: "root" } })
  const history = structuredClone(f.sessions)
  assert.equal((await f.transform("child")).at(-1), languageLockDirective("zh"))
  await f.changeLanguage("en")
  const reloaded = await f.load()
  assert.equal((await f.transform("child", reloaded)).at(-1), languageLockDirective("en"))
  assert.deepEqual(f.sessions, history)
})

test("unrelated roots, their descendants and third-party agent names remain untouched", async t => {
  const f = await fixture(t, "zh", {
    root: { agent: "build" }, general: { agent: "general", parentID: "root" }, standalone: { agent: "general" },
    occupied: { agent: "xuanyuan" }, child: { agent: "general", parentID: "occupied" },
  }, true)
  for (const id of [undefined, "missing", ...Object.keys(f.sessions)]) {
    assert.deepEqual(await f.transform(id), ["Existing system instructions"])
  }
})

test("fresh runtime ownership wins over chat.message cache after an agent switch", async t => {
  const f = await fixture(t, "zh", { root: { agent: "xuanyuan" }, child: { agent: "general", parentID: "root" } })
  await f.hooks["chat.message"]!({ sessionID: "root", agent: "xuanyuan" }, { message: {} as never, parts: [] })
  assert.equal((await f.transform("child")).length, 2)
  f.sessions.root.agent = "build"
  assert.deepEqual(await f.transform("root"), ["Existing system instructions"])
  assert.deepEqual(await f.transform("child"), ["Existing system instructions"])
  f.sessions.root.agent = "xuanyuan"
  assert.equal((await f.transform("child")).length, 2)
})

test("cyclic parent links terminate and transient lookup failures are retried", async t => {
  const f = await fixture(t, "zh", {
    a: { agent: "general", parentID: "b" }, b: { agent: "general", parentID: "a" }, root: { agent: "xuanyuan" },
  })
  assert.deepEqual(await f.transform("a"), ["Existing system instructions"])
  assert.equal(f.reads(), 2)
  f.fail(true)
  assert.deepEqual(await f.transform("root"), ["Existing system instructions"])
  f.fail(false)
  assert.equal((await f.transform("root")).at(-1), languageLockDirective("zh"))
})

test("ownership lookup expands past recent compaction summaries when necessary", async t => {
  const f = await fixture(t, "en", { root: { history: [
    { role: "user", agent: "xuanyuan" },
    ...Array.from({ length: 10 }, () => ({ role: "assistant", agent: "compaction", summary: true })),
  ] } })
  assert.equal((await f.transform("root")).at(-1), languageLockDirective("en"))
  assert.equal(f.reads(), 2)
})
