/**
 * Normalise a stored document file path to the R2 key the download endpoint
 * expects. Client-created documents store `originals/<uid>/<doc>/...`.
 * Research documents created server-side historically stored
 * `<uid>/<doc>/content.json`; the download endpoint prepends
 * `originals/<uid>/`, so passing that stored value through verbatim produced
 * `originals/<uid>/<uid>/<doc>/content.json` and a 404 — the article existed
 * in the account but never downloaded to the device.
 */
export function normalizeDocumentFileKey(path: string, uid: string | null, docId: string): string {
  const clean = path.replace(/^\/+/, '');
  if (clean.startsWith('originals/')) return clean;
  if (uid && clean.startsWith(`${uid}/`)) return `originals/${clean}`;
  if (uid && clean.startsWith(`${docId}/`)) return `originals/${uid}/${clean}`;
  return clean;
}
