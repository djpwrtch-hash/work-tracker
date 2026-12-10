/**
 * Read a JSON-array column safely. mysql2 returns JSON columns already parsed
 * (as arrays), while raw SQL, migrations or other drivers may hand back the
 * string form - accept both and always return a string array.
 */
export function parseJsonArray(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}
