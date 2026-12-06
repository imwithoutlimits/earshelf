import type { DocSection, ParsedDocument } from './model.ts';

export interface ChapterInfo { index: number; total: number; title: string }

/**
 * Which heading level counts as a "chapter". Usually the top one. But many books have ONE top heading (the book's own title) with the
 * real chapters one level down; counting only the top level made every such book "Chapter 1 of 1" from start to end. So the chapter
 * level is the highest one that has at least two sections; a document with only one section at all stays "1 of 1".
 */
export function chapterLevel(sections: DocSection[]): number | null {
  if (!sections.length) return null;
  const counts = new Map<number, number>();
  for (const s of sections) counts.set(s.level, (counts.get(s.level) ?? 0) + 1);
  const levels = [...counts.keys()].sort((a, b) => a - b);
  return levels.find((l) => (counts.get(l) ?? 0) >= 2) ?? levels[0];
}

/** The chapters of a document, in order. */
export function chaptersOf(sections: DocSection[]): DocSection[] {
  const level = chapterLevel(sections);
  return level === null ? [] : sections.filter((s) => s.level === level);
}

/** Which chapter a section belongs to (1-based), so "Chapter 4 of 11" can be shown while a sub-section is being read. */
export function chapterFor(sections: DocSection[], sectionId: string): ChapterInfo | null {
  const chapters = chaptersOf(sections);
  const level = chapterLevel(sections);
  if (!chapters.length || level === null) return null;
  let current = -1;
  for (const s of sections) {
    if (s.level === level) current++;
    if (s.id === sectionId) return { index: Math.max(0, current) + 1, total: chapters.length, title: chapters[Math.max(0, current)].title };
  }
  return null;
}

/** Best guess at the chapter for a place expressed as 0..1 through the document (used before the audio is loaded, e.g. on the library screen). Weighted by how much text there is, as listening time is. */
export function chapterAtFraction(parsed: Pick<ParsedDocument, 'blocks' | 'sections'>, fraction: number): ChapterInfo | null {
  const { blocks, sections } = parsed;
  if (!blocks.length || !sections.length) return null;
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const total = blocks.reduce((n, b) => n + Math.max(1, b.text.length), 0);
  const target = f * total;
  let acc = 0, at = blocks.length - 1;
  for (let i = 0; i < blocks.length; i++) { acc += Math.max(1, blocks[i].text.length); if (acc >= target) { at = i; break; } }
  const blockId = blocks[at].id;
  const sec = sections.find((s) => s.blockIds.includes(blockId));
  return chapterFor(sections, (sec ?? sections[0]).id);
}

/** For each chapter, the id of its first block. The reader uses this to show a chapter number beside the heading. */
export function chapterStarts(sections: DocSection[]): Map<string, number> {
  const m = new Map<string, number>();
  chaptersOf(sections).forEach((s, i) => { if (s.blockIds[0]) m.set(s.blockIds[0], i + 1); });
  return m;
}
