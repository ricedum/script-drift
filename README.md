# script-drift

Catch stale `npm run` commands when a branch removes a script. Run the check on pull requests to keep a renamed script from breaking the README or CI.

```text
README.md:48  npm run test:e2e  (script removed)
.github/workflows/ci.yml:31  npm run test:e2e  (script removed)
```

## Install

Requires Git and Node.js 22 or later. Run these commands inside the repository you want to check.

```sh
npm install --save-dev script-drift
npm exec -- script-drift --base origin/main
```

Omit `--base` to use `origin/main`. The check compares the root `package.json` in the working tree with the common ancestor of `HEAD` and the given ref. Uncommitted edits count, so you can run it before committing a rename.

## Run in pull requests

After checking out the branch with enough Git history to find the common ancestor and running `npm ci`, add this step to a Linux CI job triggered by `pull_request`.

```yaml
- name: Check references to removed npm scripts
  env:
    BASE_SHA: ${{ github.event.pull_request.base.sha }}
  run: ./node_modules/.bin/script-drift --base "$BASE_SHA"
```

| Exit code | Meaning |
| --- | --- |
| `0` | No references to removed scripts found. |
| `1` | At least one reference remains. |
| `2` | Git, input, or parsing error. |

The check reads shell-style fenced blocks in the root `README.md` and `run` steps in `.github/workflows/*.yml` or `*.yaml`. It recognizes direct, standalone `npm run` and `npm run-script` calls to literal script names. It checks root-directory workflow steps, skips optional `--if-present` calls, and leaves workspace selectors, shell expansions, and chained commands out of the report. For a multiline workflow step, the location points to the `run` block.

## Develop

```sh
npm ci
npm test
npm pack
```

[MIT](LICENSE)
