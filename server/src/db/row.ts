/**
 * Typed accessors for rows returned by node:sqlite. They fail loudly if a
 * column is missing or has an unexpected type, instead of silently casting.
 */
export type Row = Record<string, unknown>;

export class RowShapeError extends Error {
  override name = 'RowShapeError';
}

export function num(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== 'number') {
    throw new RowShapeError(`Column ${column} is not a number.`);
  }
  return value;
}

export function str(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new RowShapeError(`Column ${column} is not a string.`);
  }
  return value;
}

export function nullableStr(row: Row, column: string): string | null {
  const value = row[column];
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new RowShapeError(`Column ${column} is not a string or null.`);
  }
  return value;
}

export function bool(row: Row, column: string): boolean {
  const value = num(row, column);
  if (value !== 0 && value !== 1) {
    throw new RowShapeError(`Column ${column} is not a boolean (0/1).`);
  }
  return value === 1;
}

export function oneOf<const T extends readonly string[]>(
  row: Row,
  column: string,
  allowed: T,
): T[number] {
  const value = str(row, column);
  if (!allowed.includes(value)) {
    throw new RowShapeError(`Column ${column} has an unexpected value.`);
  }
  return value;
}
