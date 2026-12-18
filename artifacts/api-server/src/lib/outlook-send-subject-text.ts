/** Only for a server-verified case. Do not use this to identify inbound mail.
 * Preserve non-case text (including spacing and reply prefixes) verbatim.
 */
export function verifiedCaseSubject(subject: string, storedId: string): string {
  const reference = /(?:\[\s*)?\bcase\s*-?\s*\d+(?![\w-])(?:\s*\])?/gi;
  const matches = [...subject.matchAll(reference)];
  const expected = `[${storedId}]`;
  if (!matches.length) {
    const prefix = subject.match(/^(?:(?:re|fw|fwd)\s*:\s*)+/i)?.[0] ?? "";
    return `${prefix}${expected}${subject.slice(prefix.length) ? " " : ""}${subject.slice(prefix.length)}`;
  }
  // Put the canonical reference where the first reference was. For subsequent
  // duplicates remove only the reference and its immediately following space;
  // do not normalize whitespace throughout the agent's original subject.
  let result = "", cursor = 0;
  matches.forEach((match, index) => {
    result += subject.slice(cursor, match.index);
    if (index === 0) result += expected;
    cursor = match.index! + match[0].length;
    if (index > 0 && subject[cursor] === " ") cursor++;
  });
  return result + subject.slice(cursor);
}
