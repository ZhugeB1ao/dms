interface Page<T> {
  content: T[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

// Counts and reviewer choices must never silently use just part of a result.
export async function readAllPages<T extends { id: number }>(
  load: (page: number) => Promise<Page<T>>,
  signal?: AbortSignal,
): Promise<T[]> {
  const items: T[] = []
  const ids = new Set<number>()
  let expected: number | undefined
  let pageSize: number | undefined
  for (let page = 0; ; page++) {
    signal?.throwIfAborted()
    const data = await load(page)
    signal?.throwIfAborted()
    const { size, totalElements, totalPages, content } = data
    expected ??= totalElements
    pageSize ??= size
    if (
      data.page !== page ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      pageSize !== size ||
      !Number.isSafeInteger(totalElements) ||
      totalElements < 0 ||
      totalElements !== expected ||
      totalPages !== Math.ceil(totalElements / size) ||
      !Array.isArray(content) ||
      content.length !== Math.min(size, totalElements - items.length)
    )
      throw new Error('Incomplete page. Reload the list.')
    for (const row of content) {
      if (!Number.isSafeInteger(row?.id) || ids.has(row.id))
        throw new Error('The page changed. Reload the list.')
      ids.add(row.id)
      items.push(row)
    }
    if (items.length === expected) return items
  }
}
