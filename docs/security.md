# Security and limits

## What protects the gate

**The config comes from the base branch.**
A pull request cannot change the rules that apply to it. A PR that changes the config file gets the highest tier, so the change itself needs the most review.

**No pull request code runs.**
risk-gate never checks out or runs the PR code. It reads the file list and the diff through the GitHub API. With the `pull_request` event, PRs from forks do not get the API key.

**Jev can only raise the tier.**
A diff can contain text that tries to make Jev choose a low tier. The final tier is never lower than the rule tier, so put your sensitive paths in [rules](concepts/tiers.md#rules).

**It fails closed.**
Without an API key, or when the API fails or refuses, risk-gate uses the `decider.on_error` tier, which is the highest tier by default. A missing or broken config sets the status to `error`.

**Only real human approvals count.**
Approvals must be on the latest commit, from a person with write access who is not the author. Bot approvals never count. See [Which approvals count](concepts/approvals.md).

## Known limits

!!! warning "Statuses from `GITHUB_TOKEN` are not tamper-proof"
    In a pull request from a branch of the same repository, a new workflow file can also post a `risk-gate: success` status with `GITHUB_TOKEN`. The built-in rule gives such a PR the highest tier, but it cannot stop the new workflow from posting. For strict enforcement, post the status from a GitHub App and set that App as the required source of the check in the ruleset.

**Pull requests from forks.**
With the `pull_request` event, risk-gate skips PRs from forks, because GitHub gives them no secrets and a read-only token. To check them, use `pull_request_target` (see [Pull requests from forks](get-started/install.md#pull-requests-from-forks)).

**Agent detection.**
risk-gate detects agent PRs by the bot account type. An agent that uses a normal user account is not detected.

**Jev does not explain.**
Jev returns probabilities, not text. The job summary shows the probability of each tier, not a reason in words.

**Language.**
Jev is most accurate in English. Write the tier descriptions in English.

## Protect your copy of the action

Every repository that uses risk-gate runs its code with its own secrets. If you fork or host the action:

- turn on two-factor authentication for the owner account,
- protect the `main` branch and the `v*` tags with rulesets,
- turn on immutable releases,
- tell users to pin a commit SHA.
