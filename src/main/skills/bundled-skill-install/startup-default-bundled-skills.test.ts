import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadCanonicalGuides } from '../../../cli/skills/bundled-skill-guide-table'
import { isNativeChatSkillForAgent } from '../../../shared/native-chat/input/commands/native-chat-skill-visibility'
import type { SkillInstallProviderId } from '../../../shared/skills/installation/skill-install-providers'
import { discoverSkills } from '../discovery/skill-native-discovery'
import { installBundledSkills, previewBundledSkillInstall } from './bundled-skill-installation'
import { BUNDLED_SKILL_SOURCES, type BundledSkillSource } from './bundled-skill-sources'
import {
  ensureStartupDefaultGlobalBundledSkills,
  STARTUP_DEFAULT_GLOBAL_BUNDLED_SKILLS,
  type StartupDefaultBundledSkillsHost
} from './startup-default-bundled-skills'
import {
  makeSkillHome,
  removeSkillHomes,
  snapshot,
  writeCopy,
  type SkillHome
} from './testing/bundled-skill-home'

afterEach(removeSkillHomes)

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

function createTestHost(
  home: SkillHome,
  options: {
    agents?: readonly SkillInstallProviderId[]
    sources?: readonly BundledSkillSource[]
  } = {}
) {
  const agents = options.agents ?? ['claude', 'antigravity', 'codex']
  const sources = options.sources ?? BUNDLED_SKILL_SOURCES
  const serviceInput = (names: readonly string[] | undefined) => ({
    destination: { scope: 'global' as const, homeDirectory: home.home },
    agents,
    stateDirectory: home.state,
    sources,
    lockTimeoutMs: 200,
    ...(names ? { names } : {})
  })
  const planSpy = vi.fn(async (request: { names?: readonly string[] }) =>
    previewBundledSkillInstall(serviceInput(request.names))
  )
  const executeSpy = vi.fn(
    async ({
      planDigest,
      request
    }: {
      planDigest: string
      request: { names?: readonly string[] }
    }) => installBundledSkills(serviceInput(request.names), planDigest)
  )
  const host: StartupDefaultBundledSkillsHost = {
    planLocalBundledSkills: planSpy,
    executeLocalBundledSkills: executeSpy
  }
  return { host, planSpy, executeSpy }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

describe('grill-me bundled global skill registry and startup provisioning', () => {
  it('registers grill-me consistently across guides, skills/, manifest, and released digests', async () => {
    const repoRoot = resolve(import.meta.dirname, '../../../../')
    const guides = await loadCanonicalGuides()
    const guide = guides.find((entry) => entry.name === 'grill-me')
    const source = BUNDLED_SKILL_SOURCES.find((entry) => entry.name === 'grill-me')
    const skillText = await readFile(join(repoRoot, 'skills', 'grill-me', 'SKILL.md'), 'utf8')
    const manifest: unknown = JSON.parse(
      await readFile(join(repoRoot, 'resources', 'skills', 'current-manifest.json'), 'utf8')
    )
    const released: unknown = JSON.parse(
      await readFile(join(repoRoot, 'resources', 'skills', 'released-digests.json'), 'utf8')
    )

    expect(STARTUP_DEFAULT_GLOBAL_BUNDLED_SKILLS).toContain('grill-me')
    expect(guide?.markdown).toBe(skillText)
    expect(source?.text).toBe(skillText)
    expect(skillText).toContain('disable-model-invocation: true')
    expect(skillText).toContain('argument-hint: the task')
    expect(skillText).toContain('short-description: Interview one decision at a time')

    const digest = sha256(skillText)
    const manifestSkills =
      isRecord(manifest) && Array.isArray(manifest.skills) ? manifest.skills : []
    const manifestEntry = manifestSkills.find(
      (entry): entry is Record<string, unknown> => isRecord(entry) && entry.name === 'grill-me'
    )
    expect(manifestEntry?.files).toEqual([
      expect.objectContaining({ path: 'SKILL.md', identitySha256: digest })
    ])
    expect(source?.releasedDigests).toContain(digest)
    const releasedSkills =
      isRecord(released) && isRecord(released.skills) ? released.skills : undefined
    expect(releasedSkills?.['grill-me']).toContain(digest)
  })

  it('installs grill-me globally on startup, reaches Native Chat discovery, and is idempotent', async () => {
    const home = await makeSkillHome()
    const source = BUNDLED_SKILL_SOURCES.find((entry) => entry.name === 'grill-me')
    expect(source).toBeDefined()
    const { host, executeSpy } = createTestHost(home)

    const first = await ensureStartupDefaultGlobalBundledSkills(host, { env: {} })
    expect(first?.skills.map((skill) => [skill.name, skill.status])).toEqual([['grill-me', 'ran']])
    expect(executeSpy).toHaveBeenCalledTimes(1)

    const sharedSkillDir = join(home.home, '.agents', 'skills', 'grill-me')
    const claudeSkillDir = join(home.home, '.claude', 'skills', 'grill-me')
    const antigravitySkillDir = join(home.home, '.gemini', 'config', 'skills', 'grill-me')
    expect(await readFile(join(sharedSkillDir, 'SKILL.md'), 'utf8')).toBe(source?.text)
    expect(await realpath(claudeSkillDir)).toBe(await realpath(sharedSkillDir))
    expect(await realpath(antigravitySkillDir)).toBe(await realpath(sharedSkillDir))

    const discovery = await discoverSkills({ homeDir: home.home, includeCwd: false, refresh: true })
    const discovered = discovery.skills.find((skill) => skill.name === 'grill-me')
    expect(discovered).toBeDefined()
    expect(discovered?.description).toContain('Interview the user about every aspect of their task')
    expect(isNativeChatSkillForAgent('antigravity', discovered!, discovery)).toBe(true)
    expect(isNativeChatSkillForAgent('claude', discovered!, discovery)).toBe(true)
    expect(isNativeChatSkillForAgent('codex', discovered!, discovery)).toBe(true)

    const second = await ensureStartupDefaultGlobalBundledSkills(host, { env: {} })
    expect(second).toBeNull()
    expect(executeSpy).toHaveBeenCalledTimes(1)
  })

  it('links newly detected agents later without touching an existing current shared copy', async () => {
    const home = await makeSkillHome()
    const initial = createTestHost(home, { agents: ['codex'] })
    await ensureStartupDefaultGlobalBundledSkills(initial.host, { env: {} })

    const claudeSkillDir = join(home.home, '.claude', 'skills', 'grill-me')
    expect(await snapshot(claudeSkillDir)).toBe('missing')

    const later = createTestHost(home, { agents: ['codex', 'claude'] })
    const result = await ensureStartupDefaultGlobalBundledSkills(later.host, { env: {} })
    expect(result?.skills[0]?.ops).toEqual([
      expect.objectContaining({
        path: join(home.home, '.agents', 'skills', 'grill-me'),
        kind: 'keep',
        status: 'done'
      }),
      expect.objectContaining({ path: claudeSkillDir, kind: 'link', status: 'done' })
    ])
    expect(await realpath(claudeSkillDir)).toBe(
      await realpath(join(home.home, '.agents', 'skills', 'grill-me'))
    )
  })

  it('never overwrites a customized copy in shared or agent skill directories', async () => {
    const home = await makeSkillHome()
    const customText = '---\nname: grill-me\ndescription: Custom\n---\n\nUser custom body\n'
    const sharedSkillDir = join(home.home, '.agents', 'skills', 'grill-me')
    await writeCopy(sharedSkillDir, customText)

    const first = createTestHost(home, { agents: ['claude'] })
    expect(await ensureStartupDefaultGlobalBundledSkills(first.host, { env: {} })).toBeNull()
    expect(first.executeSpy).not.toHaveBeenCalled()
    expect(await readFile(join(sharedSkillDir, 'SKILL.md'), 'utf8')).toBe(customText)

    const secondHome = await makeSkillHome()
    const sharedDir2 = join(secondHome.home, '.agents', 'skills', 'grill-me')
    const claudeDir2 = join(secondHome.home, '.claude', 'skills', 'grill-me')
    const antigravityDir2 = join(secondHome.home, '.gemini', 'config', 'skills', 'grill-me')
    await writeCopy(claudeDir2, customText)

    const second = createTestHost(secondHome, { agents: ['claude', 'antigravity'] })
    const secondResult = await ensureStartupDefaultGlobalBundledSkills(second.host, { env: {} })
    expect(secondResult?.skills[0]?.ops).toEqual([
      expect.objectContaining({ path: sharedDir2, kind: 'write', status: 'done' }),
      expect.objectContaining({ path: claudeDir2, kind: 'leave', status: 'done' }),
      expect.objectContaining({ path: antigravityDir2, kind: 'link', status: 'done' })
    ])
    expect(await readFile(join(claudeDir2, 'SKILL.md'), 'utf8')).toBe(customText)
  })

  it('updates an untouched older released copy automatically', async () => {
    const home = await makeSkillHome()
    const olderText = '---\nname: grill-me\ndescription: Old\n---\n\nOld instructions\n'
    const newerText = '---\nname: grill-me\ndescription: New\n---\n\nNew instructions\n'
    const sources: BundledSkillSource[] = [
      {
        name: 'grill-me',
        text: newerText,
        releasedDigests: [sha256(olderText), sha256(newerText)]
      }
    ]
    const sharedSkillDir = join(home.home, '.agents', 'skills', 'grill-me')
    await writeCopy(sharedSkillDir, olderText)

    const { host, executeSpy } = createTestHost(home, { agents: ['codex'], sources })
    const result = await ensureStartupDefaultGlobalBundledSkills(host, { env: {} })

    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(result?.skills[0]?.ops).toEqual([
      expect.objectContaining({ path: sharedSkillDir, kind: 'update', status: 'done' })
    ])
    expect(await readFile(join(sharedSkillDir, 'SKILL.md'), 'utf8')).toBe(newerText)
  })

  it('skips automatic execution when an interrupted swap needs restore review', async () => {
    const home = await makeSkillHome()
    const currentText = BUNDLED_SKILL_SOURCES.find((entry) => entry.name === 'grill-me')!.text
    const oldSibling = join(home.home, '.agents', 'skills', '.grill-me.orca-old-1')
    await mkdir(dirname(oldSibling), { recursive: true })
    await writeCopy(oldSibling, currentText)

    const { host, executeSpy } = createTestHost(home, { agents: ['codex'] })
    const result = await ensureStartupDefaultGlobalBundledSkills(host, { env: {} })

    expect(result).toBeNull()
    expect(executeSpy).not.toHaveBeenCalled()
    expect((await lstat(oldSibling)).isDirectory()).toBe(true)
  })

  it('skips planning during E2E runs or when the host is quitting', async () => {
    const home = await makeSkillHome()
    const { host, planSpy, executeSpy } = createTestHost(home)

    expect(
      await ensureStartupDefaultGlobalBundledSkills(host, {
        env: { ORCA_E2E_USER_DATA_DIR: home.state }
      })
    ).toBeNull()
    expect(
      await ensureStartupDefaultGlobalBundledSkills(host, {
        env: {},
        isQuitting: () => true
      })
    ).toBeNull()
    expect(planSpy).not.toHaveBeenCalled()
    expect(executeSpy).not.toHaveBeenCalled()
  })
})
