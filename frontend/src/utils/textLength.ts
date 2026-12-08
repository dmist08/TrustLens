/**
 * User-facing text limits.
 *
 * The API validates `text`, `original_text`, `edited_text` and `context_note` with Python string length,
 * i.e. Unicode code points. JavaScript `String.length` counts UTF-16 code units, so an astral character
 * such as an emoji counts 2 in JS but 1 in the API. Use this helper wherever the UI mirrors an API length
 * limit (counters and submit guards).
 *
 * Do NOT use it for entity offsets, highlighting or redaction: those are UTF-16 code units by contract
 * and intentionally use `.length` / `.slice()`.
 */
export function codePointLength(text: string): number {
  let n = 0;
  // String iteration yields one item per code point (a lone surrogate counts as one, as in Python).
  for (const _ of text) n += 1; // eslint-disable-line @typescript-eslint/no-unused-vars
  return n;
}

/** The context note exactly as it is sent to the API: trimmed, never truncated; empty becomes null. */
export function normalizeContextNote(note: string | null | undefined): string | null {
  if (typeof note !== 'string') return null;
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Code-point length of the note as it will be sent (0 when no note). */
export function contextNoteLength(note: string | null | undefined): number {
  const n = normalizeContextNote(note);
  return n === null ? 0 : codePointLength(n);
}
