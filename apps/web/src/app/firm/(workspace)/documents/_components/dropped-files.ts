/**
 * Client Portal Review 3 R06: files dropped on the Documents page's Quick Upload card (already
 * checked there), handed to the Upload page with any note about files it refused. Kept in memory
 * only, never in storage or the address. The Upload page reads them when it opens, then clears.
 */
interface Handed {
  files: File[];
  problem: string | null;
}
let handed: Handed = { files: [], problem: null };

export function handFiles(files: readonly File[], problem: string | null = null): void {
  handed = { files: [...files], problem };
}

export function peekHandedFiles(): Handed {
  return handed;
}

export function clearHandedFiles(): void {
  handed = { files: [], problem: null };
}
