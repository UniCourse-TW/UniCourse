/**
 * What stays in the browser list after importing it into the account: everything the account now holds
 * is forgotten; when the account was full, the sections it could not take stay, so they can be imported
 * again after making room.
 */
export function leftAfterImport(local: string[], accountIds: Iterable<string>, overLimit: number): string[] {
  if (overLimit <= 0) return [];
  const saved = new Set(accountIds);
  return local.filter((id) => !saved.has(id));
}
