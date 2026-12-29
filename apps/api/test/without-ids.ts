const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * A value as JSON with its record ids taken out, to check that a short number (a last 4, an
 * amount) is nowhere in it: a random id can hold any four digits by chance.
 */
export function jsonWithoutIds(value: unknown): string {
  return JSON.stringify(value).replace(UUID, '');
}
