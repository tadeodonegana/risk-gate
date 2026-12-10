# Install

You need three things in the repository that you want to protect: an API key secret, a workflow file and a config file. This page covers the first two. [Configure](configure.md) covers the config file.

## Requirements

- A GitHub repository where you can add secrets, workflows and rulesets.
- An [OpenRouter](https://openrouter.ai) account. risk-gate calls the Jev model through OpenRouter.
- GitHub-hosted runners, or self-hosted runners that support the `node24` runtime.

## 1. Add the API key

Create an API key in OpenRouter. Then add it as a secret named `OPENROUTER_API_KEY`:

=== "GitHub CLI"

    ```sh
    gh secret set OPENROUTER_API_KEY --repo <owner>/<repo>
    ```

=== "Web UI"

    **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.

To use one key in all the repositories of an organization, add it as an organization secret.

!!! note "Without a key"
    If the key is missing, risk-gate does not fail open. Every PR gets the `decider.on_error` tier, which is the highest tier by default.

## 2. Add the workflow

Create `.github/workflows/risk-gate.yml`:

```yaml title=".github/workflows/risk-gate.yml"
name: risk-gate

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
  pull_request_review:
    types: [submitted, dismissed]

permissions:
  contents: read
  pull-requests: read
  statuses: write

concurrency:
  group: risk-gate-${{ github.event.pull_request.number }}
  cancel-in-progress: false

jobs:
  risk-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: tadeodonegana/risk-gate@v1
        with:
          api-key: ${{ secrets.OPENROUTER_API_KEY }}
```

What each part does:

`pull_request`
:   Runs when a PR opens or gets a new commit.

`pull_request_review`
:   Runs when someone submits or dismisses a review. Each run decides the tier, counts the approvals and sets the status.

`permissions`
:   `contents: read` reads the config file. `pull-requests: read` reads the diff and the reviews. `statuses: write` sets the `risk-gate` status.

`concurrency`
:   Runs one job at a time per PR, so an older run cannot overwrite the status of a newer one.

!!! warning "Put the config on the default branch first"
    risk-gate reads `.github/risk-gate.yml` from the base branch of the PR, not from the PR. Merge the config file into your default branch before you test with a pull request.

!!! tip "Pin the version"
    `@v1` follows the latest `v1.x` release. For the strongest supply-chain protection, pin the full commit SHA of a release and keep the version in a comment: `uses: tadeodonegana/risk-gate@<commit-sha> # v1.0.0`.

If your organization allows only selected actions, an admin must add `tadeodonegana/risk-gate@*` to the allow list.

## Pull requests from forks

With `pull_request`, GitHub gives a PR from a fork no secrets and a read-only token. risk-gate cannot call Jev or set the status there, so it skips the run and logs a notice. If `risk-gate` is a required check, a maintainer must merge such a PR with a ruleset bypass.

If your repository gets many PRs from forks, use `pull_request_target` instead of `pull_request` in the workflow:

- It runs the workflow from the base branch, with the secrets, so risk-gate can check fork PRs. risk-gate never checks out or runs the PR code: it reads the diff through the GitHub API.
- On **public** repositories, GitHub blocks `pull_request_target` by default since December 2, 2026. An admin must allow it with an [Actions event policy](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target). Private and internal repositories are not affected.
- A review on a fork PR still gets a read-only token. After the approvals, re-run the last risk-gate job of the PR.

Next: [Configure](configure.md).
