const named: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

// Docusaurus keeps TOC headings as escaped HTML; this gives their plain text,
// for places that render it as text (labels, the options index).
export const htmlToText = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi,
      (entity, dec, hex, name) =>
        dec
          ? String.fromCodePoint(Number(dec))
          : hex
            ? String.fromCodePoint(Number.parseInt(hex, 16))
            : (named[name.toLowerCase()] ?? entity),
    )
