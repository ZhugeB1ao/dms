// Lower case without Vietnamese accents, the same folding the search API applies.
const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd')

/** Ranges of `text.normalize('NFC')` that match the keyword. */
export function matchRanges(text: string, keyword: string): [number, number][] {
  const needle = fold(keyword.trim())
  if (!needle) return []
  const source = text.normalize('NFC')
  let folded = ''
  const origin: number[] = []
  for (let index = 0; index < source.length; index++)
    for (const char of fold(source[index])) {
      folded += char
      origin.push(index)
    }
  const ranges: [number, number][] = []
  for (
    let at = folded.indexOf(needle);
    at >= 0;
    at = folded.indexOf(needle, at + needle.length)
  )
    ranges.push([origin[at], origin[at + needle.length - 1] + 1])
  return ranges
}
