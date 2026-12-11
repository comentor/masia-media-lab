const cache = new Map<string, unknown>();
const LIMIT = 64;

/** Cache a pure computation by key (a generator's geometry is rebuilt per frame otherwise). Never changes results. */
export function memo<T>(key: string, build: () => T): T {
  if (cache.has(key)) return cache.get(key) as T;
  if (cache.size >= LIMIT) cache.delete(cache.keys().next().value as string);
  const value = build();
  cache.set(key, value);
  return value;
}
