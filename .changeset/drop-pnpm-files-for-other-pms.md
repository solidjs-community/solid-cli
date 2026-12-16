---
"create-solid": patch
"@solid-cli/create": patch
---

Remove the template's `pnpm-lock.yaml` and `pnpm-workspace.yaml` when the project is scaffolded with npm, yarn, bun or deno, so the new project doesn't carry a second package manager's lockfile.
