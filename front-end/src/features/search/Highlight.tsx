import { matchRanges } from '@/features/search/matchRanges.ts'

export default function Highlight({
  text,
  keyword,
}: {
  text: string
  keyword: string
}) {
  const source = text.normalize('NFC')
  const ranges = matchRanges(source, keyword)
  let end = 0
  return (
    <>
      {ranges.map(([from, to]) => {
        const before = source.slice(end, from)
        end = to
        return (
          <span key={from}>
            {before}
            <mark className="rounded bg-amber-300/30 text-inherit">
              {source.slice(from, to)}
            </mark>
          </span>
        )
      })}
      {source.slice(end)}
    </>
  )
}
