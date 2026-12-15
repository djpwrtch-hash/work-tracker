/**
 * Immutably set a value at a path. Numeric path segments target array items, so
 * an indexed path (items[0].done) must never turn an array into an object.
 */
export function setFormValueAt(prev: any, path: (string | number)[], value: any): any {
  const next = prev ? JSON.parse(JSON.stringify(prev)) : {};
  let cur: any = next;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i] as any;
    const wantArray = typeof path[i + 1] === 'number';
    const existing = cur[key];
    if (wantArray) {
      if (!Array.isArray(existing)) cur[key] = [];
    } else if (existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
      cur[key] = {};
    }
    cur = cur[key];
  }
  cur[path[path.length - 1] as any] = value;
  return next;
}
