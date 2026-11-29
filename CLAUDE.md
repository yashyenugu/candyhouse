# CLAUDE.md

Read and follow @AGENTS.md for architecture, service boundaries, how to run things locally, and testing. Everything there applies.

## Working rules (do not skip)

- **Never commit to `main`.** Start by creating a branch: `fix/...`, `feat/...`, or `chore/...`.
- When the change is ready, open a pull request with `gh pr create` and then **stop**. Do not merge. The human reviews and merges.
- Before you say a task is done, run `yarn tsc --noEmit`, `yarn lint`, and `yarn test` in each service you touched, and paste the results into your summary.
- Keep each PR to one logical change. If the task grows, split it.
- Respect the service boundaries in AGENTS.md: no service touches another service's database; cross-service changes go over Kafka or HTTP.
- Never commit secrets or `.env*` files.

## Good first prompt shape

State the goal, the service and files in scope, what is off-limits, and what "done" means (tests pass, lint and types clean). Then let me propose a plan before I write code.

## Local task queue (never commit it)

PR-sized task files (`docs/tasks/`) are kept in a local git stash named `agent-tasks`, not in the repo. Start with the index, then swap in the task file you need:

```bash
git show "$(git stash list --grep=agent-tasks -n 1 --format=%H):docs/tasks/README.md"
```

Read them with `git show` only. Do not pop, apply, drop or commit that stash. A fresh clone or cloud session does not have it; if the command fails, ask the human for the task.
