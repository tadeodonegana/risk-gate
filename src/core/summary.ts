import type { GateResult } from './approvals.ts';
import type { Decision } from './decide.ts';

/** The explanation for the job summary. The "Details" link of the risk-gate status opens it. */
export function renderSummary(d: Decision, gate: GateResult, mode: 'enforce' | 'shadow'): string {
  const approvals = d.required === 1 ? '1 human approval' : `${d.required} human approvals`;
  const approvers = gate.approvers.length ? gate.approvers.map((a) => `@${a}`).join(', ') : 'none yet';
  const footer = [
    `commit ${d.sha.slice(0, 7)}`,
    d.model ? `model ${d.model}` : '',
    d.inputTokens !== undefined ? `${d.inputTokens.toLocaleString('en-US')} input tokens` : '',
    `config ${d.configHash.slice(0, 7)}`,
  ].filter(Boolean);
  return [
    `### Risk gate: \`${d.tierName}\` · ${approvals} required`,
    '',
    ...(mode === 'shadow' ? ['> Shadow mode: this check does not block the merge.', ''] : []),
    `**Status:** ${gate.state} (${gate.description})`,
    '',
    ...d.reasons.map((r) => `- ${r}`),
    `- Valid approvals on this commit: ${approvers}.`,
    '',
    `<sub>${footer.join(' · ')}</sub>`,
    '',
  ].join('\n');
}
