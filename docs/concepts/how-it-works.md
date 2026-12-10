# How a run works

risk-gate is one CI check. It runs on two kinds of events, and each run does the full work:

- **A new commit**, or a PR that opens: `pull_request_target`.
- **A review** that someone submits or dismisses: `pull_request_review`.

```mermaid
flowchart TD
  E["Pull request event"] --> P["Read the PR"]
  P --> C["Read the config from the base branch"]
  C --> R["Rules: minimum tier"]
  R --> J["Jev: tier probabilities"]
  J --> D["Final tier = max(rules, Jev)"]
  D --> A["Count the approvals"]
  A --> S["Set the risk-gate status"]
```

## Each run decides again

risk-gate writes nothing to the pull request except its status, so it keeps no state between runs. Each run reads the current config, evaluates the rules, asks Jev and counts the approvals.

- **Cost.** Each run makes one Jev call: about US$0.0003 for a 30 KB diff. A PR with three commits and four reviews costs about US$0.002.
- **Stability.** The rules give the same result every time. Jev can, in rare borderline cases, choose a different tier on a later run of the same commit. The rule tier is always the minimum.
- **Errors.** If Jev fails on one run, the next run tries again.

## The status

risk-gate sets a commit status with the context `risk-gate` on the head commit of the PR. The description gives the tier and the count, for example `high: 1/2 approvals`. GitHub limits the description to 140 characters.

| State | When |
|---|---|
| `success` | The PR has enough valid approvals and no reviewer who counts requested changes. Always `success` in shadow mode. |
| `pending` | Approvals are missing, or a reviewer who counts requested changes. |
| `error` | The config file is missing or not valid. |

The **Details** link of the status opens the workflow run.

## The job summary

The workflow run shows the full explanation in its job summary:

- the tier, the number of approvals and the status,
- each rule that matched, with the files or the facts that made it match,
- the Jev tier and the probability of each tier,
- the agent rule, when it applies,
- the error, when Jev failed,
- the approvals that count on this commit.

The footer shows the commit, the model, the number of input tokens and a short hash of the config.

## Outputs

Each run sets these step outputs: `tier`, `required-approvals`, `approvals` and `state`. See [Action inputs and outputs](../reference/action.md).
