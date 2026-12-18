/** Serial masks are hints only; intake must confirm a unique existing asset. */
export function extractMachineSerials(text: string): string[] {
  const source = text.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[ \t]*-[ \t]*/g, "-");
  const candidates: string[] = [];
  const add = (value: string) => {
    const serial = value.toUpperCase();
    if (/\d/.test(serial) && !candidates.includes(serial)) candidates.push(serial);
  };

  // Explicit labels also preserve support for older, differently shaped serials.
  for (const match of source.matchAll(/\b(?:serial\s*(?:numbers?|no\.?|num\.?|#)?|s\/n|sn\b)[:\s#=-]*([A-Z0-9][A-Z0-9-]{4,24})\b/gi)) {
    add(match[1]!);
  }
  // Examples: ST-AF-00527GB, ST-AFR-03426GB (including lowercase email text).
  for (const match of source.matchAll(/(?<![A-Z0-9-])ST-[A-Z]{2,4}-\d{5}[A-Z]{2}(?![A-Z0-9-])/gi)) add(match[0]);

  // Retain the previous context-based alphanumeric formats.
  for (const match of source.matchAll(/(?:serial|s\/n|asset|machine|unit|device|model)[^\n]{0,80}?\b([A-Z]{1,4}[0-9]{4,12}[A-Z0-9]*)\b/gi)) add(match[1]!);

  // Examples: 332340, 232675-4. Avoid extracting pieces of longer identifiers,
  // phone numbers, case references, URLs, and explicitly labelled non-asset IDs.
  for (const line of source.split(/\r?\n/)) {
    for (const match of line.matchAll(/(?<![A-Z0-9-])\d{6}(?:-\d{1,4})?(?![A-Z0-9-])/gi)) {
      const prefix = line.slice(0, match.index);
      if (/\b(?:phone|tel(?:ephone)?|mobile|fax|invoice|order|purchase|postal|postcode|zip|ticket|case|date)\s*(?:(?:number|no\.?|ref)\s*)?[:#=-]?\s*$/i.test(prefix)) continue;
      if (/https?:\/\/\S*$|(?:^|\s)\+[\d ()-]*$/i.test(prefix) || line[match.index + match[0].length] === "@") continue;
      if (/\b(?:phone|tel(?:ephone)?|mobile|fax)\b/i.test(line) && !/\b(?:machine|serial|s\/n|asset|unit|device)\b/i.test(prefix)) continue;
      add(match[0]);
    }
  }
  return candidates;
}
