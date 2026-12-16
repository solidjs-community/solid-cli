import { defineCommand } from "citty";
import { createVanilla } from "./create-vanilla";
import * as p from "@clack/prompts";
import { cancelable, spinnerify } from "@solid-cli/utils/ui";
import { createStart } from "./create-start";
import { createSolidV2 } from "./create-solid-v2";
import {
	GIT_IGNORE,
	isValidTemplate,
	LIBRARY_TEMPLATES,
	PROJECT_TYPES,
	ProjectType,
	START_DEVTOOLS_PACKAGE,
	START_DEVTOOLS_VERSION,
} from "./utils/constants";
import { fetchTemplatesManifest, groupKeyFor, ManifestTemplate, resolveGroup } from "./utils/manifest";
import { fuzzyScore, rankedOptionsFn } from "./utils/fuzzy";
import { addDevDependency } from "./utils/dev-deps";
import { removeForeignLockfiles } from "./utils/lockfiles";
import { detectPackageManager } from "@solid-cli/utils/package-manager";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createLibrary } from "./create-library";
import { readFile, writeFile } from "node:fs/promises";
export { createVanilla, createStart, createLibrary, createSolidV2 };

const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
	solid: "Solid 2.0",
	start: "SolidStart (Solid 1.x)",
	vanilla: "SolidJS + Vite (Solid 1.x)",
	library: "Library",
};

export const createSolid = (version: string) =>
	defineCommand({
		meta: {
			name: "create-solid",
			description: "A CLI for scaffolding new Solid projects",
			version: version,
		},
		args: {
			"projectNamePositional": {
				type: "positional",
				required: false,
				description: "Project name",
			},
			"templatePositional": {
				type: "positional",
				required: false,
				description: "Template name",
			},
			"project-name": {
				type: "string",
				required: false,
				alias: "p",
				description: "Project name",
			},
			"template": {
				type: "string",
				required: false,
				alias: "t",
				description: "Template name",
			},
			"solid": {
				type: "boolean",
				required: false,
				description: "Create a Solid 2.0 project",
			},
			"solidstart": {
				type: "boolean",
				required: false,
				alias: "s",
				description: "Create a SolidStart project",
			},
			"v2": {
				type: "boolean",
				required: false,
				description: "Create a SolidStart v2 project",
			},
			"library": {
				type: "boolean",
				required: false,
				alias: "l",
				description: "Create a Library project",
			},
			"vanilla": {
				type: "boolean",
				required: false,
				alias: "v",
				description: "Create a vanilla (SolidJS + Vite) project",
			},
			"ssr": {
				type: "boolean",
				required: false,
				description: "Enable server-side rendering (Solid 2.0 templates that support it)",
			},
			"devtools": {
				type: "boolean",
				required: false,
				description: `Add ${START_DEVTOOLS_PACKAGE} (Solid 2.0 projects only)`,
			},
			"ts": {
				type: "boolean",
				required: false,
				description: "Use typescript",
			},
			"js": {
				type: "boolean",
				required: false,
				description: "Use javascript",
			},
		},
		async run({
			args: {
				projectNamePositional,
				templatePositional,
				"project-name": projectNameOptional,
				"template": templateOptional,
				solid,
				solidstart,
				library,
				vanilla,
				ssr,
				devtools,
				ts,
				js,
				v2,
			},
		}) {
			// Show prompts for any unknown arguments
			let projectName = projectNamePositional ?? projectNameOptional;
			let template = templatePositional ?? templateOptional;
			let projectType: ProjectType | undefined = solid
				? "solid"
				: solidstart
					? "start"
					: vanilla
						? "vanilla"
						: library
							? "library"
							: undefined;
			// False if user has selected ts, true if they have selected js, and undefined if they've done neither
			let useJS = ts ? !ts : js ? js : undefined;
			// Live template lists/paths from the templates repo; undefined falls back to the baked-in lists
			const manifest = await fetchTemplatesManifest();
			projectName ??= await cancelable(
				p.text({ message: "Project Name", placeholder: "solid-project", defaultValue: "solid-project" }),
			);
			projectType ??= await cancelable(
				p.select({
					message: "What type of project would you like to create?",
					initialValue: "solid",
					options: PROJECT_TYPES.map((t) => ({
						value: t,
						label: PROJECT_TYPE_LABELS[t],
					})),
				}),
			);
			if (!projectType) return;

			let useV2: string | undefined;
			if (projectType === "start") {
				useV2 = v2
					? "v2"
					: await cancelable(
							p.select({
								message: "Which version of SolidStart?",
								initialValue: "v2",
								options: [
									{ value: "v2", label: "2 (Stable)" },
									{ value: "v1", label: "1 (Legacy)" },
								],
							}),
						);
			}
			const isV2 = useV2 === "v2";

			const group = projectType === "library" ? undefined : resolveGroup(manifest, groupKeyFor(projectType, isV2));
			const template_opts: ManifestTemplate[] = group
				? group.templates
				: LIBRARY_TEMPLATES.map((name) => ({ name }));

			// TypeScript-only templates (manifest `tsOnly`, e.g. with-tsrx): the JS conversion
			// would delete files the template depends on (tsconfig.json carries its editor and
			// compiler wiring), so never offer or perform it
			const tsOnlyNotice = (name: string) =>
				p.log.info(`The ${name} template is TypeScript-only — continuing with TypeScript`);
			if (template && template_opts.find((t) => t.name === template)?.tsOnly) {
				if (useJS) tsOnlyNotice(template);
				useJS = false;
			}

			// Don't offer javascript if `projectType` is library
			useJS ??= projectType === "library" ? false : !(await cancelable(p.confirm({ message: "Use Typescript?" })));
			const availableTemplates = template_opts.filter((t) => (useJS ? t : !t.name.startsWith("js")));
			// clack's autocomplete always focuses options[0] when the search box is empty (it only
			// honors `initialValue` for multi-select), so the manifest's `default`-flagged template
			// has to be sorted to the front to keep it preselected, same as the old `p.select` did.
			const defaultTemplate = availableTemplates.find((t) => t.default);
			const orderedTemplates = defaultTemplate
				? [defaultTemplate, ...availableTemplates.filter((t) => t !== defaultTemplate)]
				: availableTemplates;
			template ??= await cancelable(
				p.autocomplete({
					message: "Which template would you like to use?",
					placeholder: "Type to search...",
					// clack's default substring filter would re-filter our fuzzy-ranked options and break
					// non-contiguous matches (e.g. "wath" -> "with-auth") and the placeholder Tab-fill guard,
					// so supply an equivalent fuzzy filter (asserted in tests/cli.test.ts).
					filter: (search, option) => fuzzyScore(search, option.label ?? String(option.value)) > 0,
					validate: (value) => (value === undefined ? "No matching template." : undefined),
					options: rankedOptionsFn(orderedTemplates.map((t) => ({ label: t.name, value: t.name }))),
				}),
			);

			if (!template) return;
			const chosenTemplate = template_opts.find((t) => t.name === template);

			// A tsOnly template picked from the interactive list after the user chose
			// JavaScript: tell them and continue as TypeScript
			if (chosenTemplate?.tsOnly && useJS) {
				tsOnlyNotice(template);
				useJS = false;
			}

			// SSR flip: only offered on Solid 2.0 templates that support it (e.g. "basic")
			let enableSSR = false;
			if (projectType === "solid" && chosenTemplate?.ssrToggle) {
				enableSSR =
					ssr ??
					(await cancelable(
						p.confirm({ message: "Enable server-side rendering (streaming SSR)?", initialValue: false }),
					));
			} else if (ssr) {
				p.log.warn(`--ssr is not supported for this template and will be ignored`);
			}

			// Dev toolbar: only offered on Solid 2.0 projects (it peer-deps on solid-js 2.0)
			let addDevtools = false;
			if (projectType === "solid") {
				addDevtools =
					devtools ??
					(await cancelable(
						p.confirm({ message: `Add ${START_DEVTOOLS_PACKAGE} (development toolbar)?`, initialValue: false }),
					));
			} else if (devtools) {
				p.log.warn(`--devtools is only supported for Solid 2.0 projects and will be ignored`);
			}

			// Need to transpile if the user wants Jabascript, but their selected template isn't Javascript
			const transpileToJS = useJS && !template.startsWith("js");
			if (projectType === "solid" && chosenTemplate) {
				await spinnerify({
					startText: "Creating project",
					finishText: "Project created 🎉",
					fn: () => createSolidV2({ template, destination: projectName, path: group?.path }, transpileToJS, enableSSR),
				});
			} else if (projectType === "start" && chosenTemplate) {
				await spinnerify({
					startText: "Creating project",
					finishText: "Project created 🎉",
					fn: () => createStart({ template, destination: projectName, path: group?.path }, transpileToJS, isV2),
				});
			} else if (projectType === "library" && isValidTemplate("library", template)) {
				await spinnerify({
					startText: "Creating project",
					finishText: "Project created 🎉",
					fn: () => createLibrary({ destination: projectName }),
				});
			} else if (projectType === "vanilla" && chosenTemplate) {
				await spinnerify({
					startText: "Creating project",
					finishText: "Project created 🎉",
					fn: () => createVanilla({ template, destination: projectName, path: group?.path }, transpileToJS),
				});
			} else {
				p.log.error(`Template ${template} is not valid for project type ${projectType}`);
				process.exit(0);
			}
			// The Solid vite plugin mounts the toolbar automatically in development,
			// so adding the dependency is the whole setup
			if (addDevtools) {
				await addDevDependency(projectName, START_DEVTOOLS_PACKAGE, START_DEVTOOLS_VERSION);
			}
			// Add .gitignore
			writeFileSync(join(projectName, ".gitignore"), GIT_IGNORE);
			const pM = detectPackageManager();
			removeForeignLockfiles(projectName, pM.name);
			// Add "Created with Solid CLI" text to bottom of README
			const readmePath = `${projectName}/README.md`;
			if (existsSync(readmePath)) {
				const contents = (await readFile(readmePath)).toString();
				if (!contents.includes("This project was created with the [Solid CLI]"))
					await writeFile(
						readmePath,
						contents +
							"\n## This project was created with the [Solid CLI](https://github.com/solidjs-community/solid-cli)\n",
					);
			}
			// Next steps..
			p.note(
				(projectName === "." ? "" : `cd ${projectName}\n`) +
					`${pM.name} install
${pM.name} ${pM.runScriptCommand("dev")}`,
				"To get started, run:",
			);
		},
	});
