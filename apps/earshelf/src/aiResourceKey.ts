/** Normalise titles so accents and whitespace differences do not create duplicate AI resources. */
export function normalizeAiResourceTitle(title: string): string {
  return title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
