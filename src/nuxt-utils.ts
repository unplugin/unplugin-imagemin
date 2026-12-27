export function toArray<T>(val: T | readonly T[] | null | undefined): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? [...val] : [val as T];
}
