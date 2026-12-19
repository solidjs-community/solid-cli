import { log } from "@clack/prompts";
type Exclude<T, U> = T extends U ? never : T;

export const cancelable = async <T = unknown>(
	prompt: Promise<T | symbol>,
	cancelMessage: string = "Canceled",
): Promise<Exclude<T, symbol>> => {
	const value = await prompt;

	if (typeof value === "symbol") {
		log.warn(cancelMessage);
		process.exit(0);
	}

	return value as Exclude<T, symbol>;
};
