import { describe, expect, it, vi } from 'vitest';
import type { Review } from '../src/core/approvals.ts';
import type { JevAnswer } from '../src/core/decide.ts';
import type { ChangedFile } from '../src/core/rules.ts';
import type { GitHubPort, PullRequest, StatusState } from '../src/github.ts';
import type { AskJevOptions } from '../src/jev.ts';
import { run, type RunInputs } from '../src/run.ts';
import { configText, file } from './fixtures.ts';

/** An in-memory GitHub for one PR. */
class FakeGitHub implements GitHubPort {
  pr: PullRequest = { number: 7, headSha: 'sha-1', baseRef: 'main', author: 'mallory', authorIsBot: false, isFork: false };
  files: ChangedFile[] = [file('src/app.ts'), file('db/migrations/9.sql')];
  reviews: Review[] = [];
  writers = new Set(['alice', 'bob']);
  configs: Record<string, string> = { 'main:.github/risk-gate.yml': configText() };
  statuses: { sha: string; state: StatusState; description: string; targetUrl?: string }[] = [];

  getPull = async () => ({ ...this.pr });
  getFile = async (ref: string, path: string) => this.configs[`${ref}:${path}`] ?? null;
  listFiles = async () => this.files;
  listReviews = async () => this.reviews;
  hasWriteAccess = async (login: string) => this.writers.has(login.toLowerCase());
  setStatus = async (sha: string, state: StatusState, description: string, targetUrl?: string) => {
    this.statuses.push({ sha, state, description, targetUrl });
  };
}

const jevAnswer: JevAnswer = {
  model: 'typesafe/jev-1.14',
  tierProbabilities: [0.7, 0.2, 0.08, 0.02],
  inputTokens: 500,
};

const RUN_URL = 'https://github.com/o/r/actions/runs/42';

const inputs = (eventName = 'pull_request'): RunInputs => ({
  prNumber: 7,
  eventName,
  configPath: '.github/risk-gate.yml',
  apiUrl: 'https://openrouter.ai/api/v1',
  apiKey: 'sk-test',
  runUrl: RUN_URL,
});

const setup = () => {
  const gh = new FakeGitHub();
  const ask = vi.fn(async (_o: AskJevOptions) => jevAnswer);
  const deps = { gh, ask, log: () => {}, warn: vi.fn() };
  return { gh, ask, deps };
};

const approve = (login: string, commitId = 'sha-1'): Review => ({ login, state: 'APPROVED', commitId, isBot: false });

describe('run', () => {
  it('decides on a new commit and sets a pending status that links to the run', async () => {
    const { gh, ask, deps } = setup();
    const result = await run(inputs(), deps);

    expect(ask).toHaveBeenCalledOnce();
    // The rule floor "high" beats the Jev tier "low".
    expect(result.decision).toMatchObject({ tierName: 'high', required: 2, sha: 'sha-1' });
    expect(result.mode).toBe('enforce');
    expect(gh.statuses).toEqual([{ sha: 'sha-1', state: 'pending', description: 'high: 0/2 approvals', targetUrl: RUN_URL }]);

    // Jev sees the migration diff first.
    const sent = ask.mock.calls[0]?.[0] as { state: { diffs: { file: string }[] } };
    expect(sent.state.diffs[0]?.file).toBe('db/migrations/9.sql');
  });

  it('decides again on a review event and passes when the approvals arrive', async () => {
    const { gh, ask, deps } = setup();
    await run(inputs(), deps);
    gh.reviews = [approve('alice'), approve('bob')];
    const result = await run(inputs('pull_request_review'), deps);

    expect(ask).toHaveBeenCalledTimes(2);
    expect(result.gate?.approvers).toEqual(['alice', 'bob']);
    expect(gh.statuses.at(-1)).toMatchObject({ sha: 'sha-1', state: 'success', description: 'high: 2/2 approvals' });
  });

  it('stops counting old approvals after a new commit', async () => {
    const { gh, deps } = setup();
    gh.reviews = [approve('alice'), approve('bob')];
    await run(inputs(), deps);
    expect(gh.statuses.at(-1)?.state).toBe('success');
    gh.pr.headSha = 'sha-2';
    await run(inputs(), deps);
    expect(gh.statuses.at(-1)).toMatchObject({ sha: 'sha-2', state: 'pending', description: 'high: 0/2 approvals' });
  });

  it('uses the current config on each run', async () => {
    const { gh, deps } = setup();
    await run(inputs(), deps);
    gh.configs['main:.github/risk-gate.yml'] = configText({ extra: 'mode: shadow' });
    const result = await run(inputs('pull_request_review'), deps);
    expect(result.mode).toBe('shadow');
    expect(gh.statuses.at(-1)).toMatchObject({ state: 'success', description: 'shadow · high: 0/2 approvals' });
  });

  it('asks for 1 human approval on a low-risk PR from a bot', async () => {
    const { gh, deps } = setup();
    gh.pr = { ...gh.pr, author: 'claude[bot]', authorIsBot: true };
    gh.files = [file('README.md')];
    const result = await run(inputs(), deps);
    expect(result.decision).toMatchObject({ tierName: 'low', required: 1 });
    expect(gh.statuses.at(-1)).toMatchObject({ sha: 'sha-1', state: 'pending', description: 'low: 0/1 approvals' });
  });

  it('fails closed without an API key, and tries Jev again on the next run', async () => {
    const { gh, ask, deps } = setup();
    const failed = await run({ ...inputs(), apiKey: '' }, deps);
    expect(ask).not.toHaveBeenCalled();
    expect(failed.decision).toMatchObject({ tierName: 'critical', error: 'no api-key input' });
    expect(deps.warn).toHaveBeenCalled();
    expect(gh.statuses.at(-1)?.state).toBe('pending');

    const retried = await run(inputs('pull_request_review'), deps);
    expect(ask).toHaveBeenCalledOnce();
    expect(retried.decision?.tierName).toBe('high');
  });

  it('sets an error status when the base branch has no config', async () => {
    const { gh, deps } = setup();
    gh.configs = {};
    await expect(run(inputs(), deps)).rejects.toThrow(/No config file/);
    expect(gh.statuses).toEqual([
      { sha: 'sha-1', state: 'error', description: 'No .github/risk-gate.yml on main', targetUrl: RUN_URL },
    ]);
  });

  it('skips fork PRs on pull_request and pull_request_review (no secrets, read-only token)', async () => {
    const { gh, ask, deps } = setup();
    gh.pr.isFork = true;
    for (const event of ['pull_request', 'pull_request_review']) {
      expect((await run(inputs(event), deps)).skipped).toMatch(/comes from a fork.*pull-requests-from-forks/);
    }
    expect(ask).not.toHaveBeenCalled();
    expect(gh.statuses).toEqual([]);
  });

  it('checks fork PRs on pull_request_target', async () => {
    const { gh, deps } = setup();
    gh.pr.isFork = true;
    const result = await run(inputs('pull_request_target'), deps);
    expect(result.skipped).toBeUndefined();
    expect(gh.statuses.at(-1)?.state).toBe('pending');
  });
});
