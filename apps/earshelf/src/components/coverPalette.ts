/**
 * Documents have no cover image, so each one gets a quiet typographic cover
 * made from its id. The same document always gets the same cover — in the
 * library (DocCover), and on the Android lock-screen card, where the native
 * session redraws this exact palette/motif as the media artwork bitmap
 * (apps/earshelf/android/.../audio/CoverArt.java). Keep the two in step:
 * nativePlayer.ts passes bg/ink/art/seed across the bridge on loadDocument.
 */
export type CoverArt = 'sun' | 'bars' | 'rings' | 'lines' | 'dots' | 'waves';
export interface CoverPalette { bg: string; ink: string; art: CoverArt }

export const COVERS: CoverPalette[] = [
  { bg: '#c9962f', ink: '#1c1a14', art: 'sun' },
  { bg: '#3a444d', ink: '#f1efe8', art: 'bars' },
  { bg: '#27438a', ink: '#eef0fa', art: 'rings' },
  { bg: '#27322f', ink: '#eceee9', art: 'lines' },
  { bg: '#f3f2ec', ink: '#1d1d1b', art: 'dots' },
  { bg: '#6d3d5a', ink: '#f6ecf1', art: 'waves' },
];
// FNV-1a with a final mix, so ids that differ only slightly still get different covers.
export const coverSeed = (id: string): number => { let h = 2166136261; for (let k = 0; k < id.length; k++) { h ^= id.charCodeAt(k); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return h >>> 0; };
export const coverFor = (id: string): CoverPalette => COVERS[coverSeed(id) % COVERS.length];
