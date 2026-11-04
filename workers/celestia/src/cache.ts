/**
 * Caches a slow lookup (Discord emojis, wiki titles) per Worker isolate. A failed reload
 * keeps the last good value; a failure with nothing cached returns `empty`, never throws.
 */
export function cachedValue<T>(
	label: string,
	load: () => Promise<T>,
	empty: T,
	ttlMs = 10 * 60 * 1000,
	now: () => number = Date.now,
): () => Promise<T> {
	let cached: { at: number; value: T } | null = null;
	return async () => {
		if (cached && now() - cached.at < ttlMs) return cached.value;
		try {
			cached = { at: now(), value: await load() };
			return cached.value;
		} catch (error) {
			console.error(`Loading ${label} failed:`, (error as Error).message);
			return cached?.value ?? empty;
		}
	};
}
