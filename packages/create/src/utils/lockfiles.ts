import { rmSync } from "node:fs";
import { join } from "node:path";

/** Files in the templates that only pnpm reads */
const PNPM_FILES = ["pnpm-lock.yaml", "pnpm-workspace.yaml"];

/**
 * Templates ship pnpm's lockfile and workspace config. When the project is
 * scaffolded with another package manager they are stale: that manager
 * writes its own lockfile, and hosts such as Vercel pick pnpm when they
 * see `pnpm-lock.yaml`. Remove them unless pnpm is the package manager.
 */
export const removeForeignLockfiles = (projectDir: string, packageManager: string) => {
	if (packageManager === "pnpm") return;
	for (const file of PNPM_FILES) rmSync(join(projectDir, file), { force: true });
};
