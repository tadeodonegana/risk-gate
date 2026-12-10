import { loadConfig, type Config } from './config.ts';
import { evaluateGate, latestReviews, type GateResult } from './core/approvals.ts';
import { decide, type Decision, type JevAnswer, type JevOutcome } from './core/decide.ts';
import { evaluateRules, type ChangedFile, type RulesResult } from './core/rules.ts';
import { buildState } from './core/state.ts';
import type { GitHubPort } from './github.ts';
import type { AskJevOptions } from './jev.ts';

export interface RunInputs {
  prNumber: number;
  eventName: string;
  configPath: string;
  apiUrl: string;
  apiKey: string;
  /** The workflow run. The "Details" link of the status opens it. */
  runUrl?: string;
}

export interface RunDeps {
  gh: GitHubPort;
  ask: (o: AskJevOptions) => Promise<JevAnswer>;
  log: (message: string) => void;
  warn: (message: string) => void;
}

export interface RunResult {
  skipped?: string;
  decision?: Decision;
  gate?: GateResult;
  mode?: 'enforce' | 'shadow';
}

/**
 * One gate run, on every event: read the config, decide the tier (rules and Jev),
 * count the valid approvals and set the risk-gate status. Nothing is cached between runs.
 */
export async function run(inputs: RunInputs, deps: RunDeps): Promise<RunResult> {
  const { gh } = deps;
  const pr = await gh.getPull(inputs.prNumber);

  // Only pull_request_target gives fork PRs the secrets and a token that can set the status.
  if (pr.isFork && inputs.eventName !== 'pull_request_target') {
    return {
      skipped: `This PR comes from a fork. GitHub gives the ${inputs.eventName} event no secrets and a read-only token for fork PRs, so risk-gate cannot run. See https://risk-gate.readthedocs.io/en/latest/get-started/install/#pull-requests-from-forks`,
    };
  }

  // The config comes from the base branch, so a PR cannot change its own rules.
  const configText = await gh.getFile(pr.baseRef, inputs.configPath);
  if (configText === null) {
    await gh.setStatus(pr.headSha, 'error', `No ${inputs.configPath} on ${pr.baseRef}`, inputs.runUrl);
    throw new Error(`No config file at ${inputs.configPath} on the base branch ${pr.baseRef}.`);
  }
  let cfg: Config;
  try {
    cfg = loadConfig(configText);
  } catch (e) {
    await gh.setStatus(pr.headSha, 'error', 'Invalid risk-gate config. See the job log.', inputs.runUrl);
    throw e;
  }

  const files = await gh.listFiles(pr.number);
  const rules = evaluateRules(cfg, files, pr.author, inputs.configPath);
  const { jev, omittedDiffs } = await classify(cfg, files, rules, inputs, deps);
  if ('error' in jev) deps.warn(`Jev failed, so the gate fails closed: ${jev.error}`);
  const decision = decide({ cfg, rules, jev, author: pr.author, authorIsBot: pr.authorIsBot, sha: pr.headSha, omittedDiffs });
  deps.log(`Decision for ${pr.headSha}: ${decision.tierName}, ${decision.required} approvals.`);

  const latest = latestReviews(await gh.listReviews(pr.number));
  const writers = new Set<string>();
  for (const [key, review] of latest) {
    if (!review.isBot && review.state !== 'DISMISSED' && (await gh.hasWriteAccess(review.login))) writers.add(key);
  }
  const gate = evaluateGate({ decision, latest, headSha: pr.headSha, author: pr.author, writers, mode: cfg.mode });
  await gh.setStatus(pr.headSha, gate.state, gate.description, inputs.runUrl);
  deps.log(`Status ${gate.state}: ${gate.description}`);
  return { decision, gate, mode: cfg.mode };
}

async function classify(
  cfg: Config,
  files: ChangedFile[],
  rules: RulesResult,
  inputs: RunInputs,
  deps: RunDeps,
): Promise<{ jev: JevOutcome; omittedDiffs: number }> {
  if (!inputs.apiKey) return { jev: { error: 'no api-key input' }, omittedDiffs: 0 };
  try {
    const { state, omittedDiffs } = buildState(files, rules.hitFiles, cfg.decider.maxStateBytes);
    const jev = await deps.ask({
      apiUrl: inputs.apiUrl,
      apiKey: inputs.apiKey,
      model: cfg.decider.model,
      state,
      tierDescriptions: cfg.tiers.map((t) => t.description),
    });
    return { jev, omittedDiffs };
  } catch (e) {
    return { jev: { error: (e as Error).message }, omittedDiffs: 0 };
  }
}
