/** An explicit // tag owns its text through single spaces. Two spaces end it,
 * as does an explicit #, @ or another // shortcut. Keep offsets in raw text. */
export function slashTagSpans(text: string) {
  const spans: { start: number; end: number; query: string; open: boolean }[] = [];
  const markers = /(?:^|\s)\/\/(?!\/)/g;
  for (const marker of text.matchAll(markers)) {
    const start = marker.index! + marker[0].length - 2;
    const rest = text.slice(start + 2);
    const boundary = rest.search(/ {2,}|[\r\n#@]|\s+(?=\/\/)/);
    const query = boundary < 0 ? rest : rest.slice(0, boundary);
    spans.push({ start, end: start + 2 + query.length, query, open: boundary < 0 });
  }
  return spans;
}
