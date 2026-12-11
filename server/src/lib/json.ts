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
    } catch (e) {
      // Treat a malformed column as empty so one bad row cannot break attendance
      // or leave listings, but do not hide data corruption completely.
      console.warn('[json] Ignoring malformed JSON array column:', (e as Error).message);
      return [];
    }
  }
  return [];
}
