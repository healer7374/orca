import type {
  BundledSkillInstallResult,
  BundledSkillOpKind,
  BundledSkillPlan,
  LocalBundledSkillExecuteRequest,
  LocalBundledSkillPlanRequest
} from '../../../shared/skills/bundled/bundled-skill-plan'

export const STARTUP_DEFAULT_GLOBAL_BUNDLED_SKILLS = ['grill-me'] as const

const SAFE_STARTUP_OP_KINDS = new Set<BundledSkillOpKind>(['write', 'copy', 'link', 'update'])

export type StartupDefaultBundledSkillsHost = {
  planLocalBundledSkills(request: LocalBundledSkillPlanRequest): Promise<BundledSkillPlan>
  executeLocalBundledSkills(
    request: LocalBundledSkillExecuteRequest
  ): Promise<BundledSkillInstallResult>
}

export type StartupDefaultBundledSkillsOptions = {
  names?: readonly string[]
  env?: NodeJS.ProcessEnv
  isQuitting?: () => boolean
}

function hasSafeStartupWork(plan: BundledSkillPlan): boolean {
  return plan.skills.some((entry) =>
    entry.ops.some(
      (op) =>
        SAFE_STARTUP_OP_KINDS.has(op.kind) ||
        op.cleanup.some((item) => item.action === 'delete') ||
        Boolean(op.previous?.length)
    )
  )
}

function requiresInteractiveReview(plan: BundledSkillPlan): boolean {
  return plan.skills.some((entry) =>
    entry.ops.some(
      (op) =>
        op.kind === 'restore' ||
        op.kind === 'replace' ||
        op.cleanup.some((item) => item.action === 'backup')
    )
  )
}

/** Installs unconfigured default global skills without overwriting customized or conflicting copies. */
export async function ensureStartupDefaultGlobalBundledSkills(
  host: StartupDefaultBundledSkillsHost,
  options: StartupDefaultBundledSkillsOptions = {}
): Promise<BundledSkillInstallResult | null> {
  const env = options.env ?? process.env
  if (env.ORCA_E2E_USER_DATA_DIR || options.isQuitting?.()) {
    return null
  }
  const names = options.names ?? STARTUP_DEFAULT_GLOBAL_BUNDLED_SKILLS
  if (names.length === 0) {
    return null
  }
  const request: LocalBundledSkillPlanRequest = { names: [...names] }
  const plan = await host.planLocalBundledSkills(request)
  if (!hasSafeStartupWork(plan) || requiresInteractiveReview(plan) || options.isQuitting?.()) {
    return null
  }
  return host.executeLocalBundledSkills({ planDigest: plan.planDigest, request })
}
