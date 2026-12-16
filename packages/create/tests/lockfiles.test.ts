import { expect, it } from "vitest";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeForeignLockfiles } from "../src/utils/lockfiles";

const scaffold = () => {
	const dir = mkdtempSync(join(tmpdir(), "solid-cli-lockfiles-"));
	for (const f of ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json"]) writeFileSync(join(dir, f), "");
	return dir;
};

it.each(["npm", "yarn", "bun", "deno"])("removes pnpm files for %s", (pm) => {
	const dir = scaffold();
	removeForeignLockfiles(dir, pm);
	expect(existsSync(join(dir, "pnpm-lock.yaml"))).toBe(false);
	expect(existsSync(join(dir, "pnpm-workspace.yaml"))).toBe(false);
	expect(existsSync(join(dir, "package.json"))).toBe(true);
});

it("keeps pnpm files for pnpm", () => {
	const dir = scaffold();
	removeForeignLockfiles(dir, "pnpm");
	expect(existsSync(join(dir, "pnpm-lock.yaml"))).toBe(true);
	expect(existsSync(join(dir, "pnpm-workspace.yaml"))).toBe(true);
});

it("does nothing when the template has no pnpm files", () => {
	const dir = mkdtempSync(join(tmpdir(), "solid-cli-lockfiles-"));
	expect(() => removeForeignLockfiles(dir, "bun")).not.toThrow();
});
