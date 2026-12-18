import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useCrudPage } from '@/shared/hooks/useCrudPage.ts'

interface TestItem {
  id: number
  code: string
  name: string
  isActive: boolean
}

const seedItems: TestItem[] = [
  { id: 1, code: 'A', name: 'Item A', isActive: true },
  { id: 2, code: 'B', name: 'Item B', isActive: true },
]

it('loại bỏ mục vừa ngưng dùng khỏi danh sách khi đang lọc Active only và truyền AbortSignal', async () => {
  const fetchList = vi.fn(async () => seedItems)
  const deactivateItem = vi.fn(async (id: number, signal?: AbortSignal) => {
    expect(signal).toBeInstanceOf(AbortSignal)
    return { id, code: 'A', name: 'Item A', isActive: false }
  })

  const { result } = renderHook(() =>
    useCrudPage<TestItem>({
      fetchList,
      createItem: vi.fn(),
      updateItem: vi.fn(),
      deactivateItem,
      loadErrorMessage: 'Load error',
      deactivateErrorMessage: 'Deactivate error',
    }),
  )

  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.items).toHaveLength(2)

  act(() => {
    result.current.setStatusFilter('active')
  })
  await waitFor(() => expect(result.current.loading).toBe(false))

  act(() => {
    result.current.openDeactivateModal(seedItems[0])
  })
  await act(async () => {
    await result.current.handleConfirmDeactivate()
  })

  expect(deactivateItem).toHaveBeenCalledWith(1, expect.any(AbortSignal))
  expect(result.current.items).toEqual([
    { id: 2, code: 'B', name: 'Item B', isActive: true },
  ])
})

it('kích hoạt lại mục đã ngưng dùng và cập nhật danh sách', async () => {
  const inactiveItem: TestItem = {
    id: 1,
    code: 'A',
    name: 'Item A',
    isActive: false,
  }
  const fetchList = vi.fn(async () => [inactiveItem, seedItems[1]])
  const reactivateItem = vi.fn(async (id: number, signal?: AbortSignal) => {
    expect(signal).toBeInstanceOf(AbortSignal)
    return { id, code: 'A', name: 'Item A', isActive: true }
  })

  const { result } = renderHook(() =>
    useCrudPage<TestItem>({
      fetchList,
      createItem: vi.fn(),
      updateItem: vi.fn(),
      deactivateItem: vi.fn(),
      reactivateItem,
      loadErrorMessage: 'Load error',
      deactivateErrorMessage: 'Deactivate error',
    }),
  )

  await waitFor(() => expect(result.current.loading).toBe(false))
  await act(async () => {
    await result.current.handleReactivate(inactiveItem)
  })

  expect(reactivateItem).toHaveBeenCalledWith(1, expect.any(AbortSignal))
  expect(result.current.items[0].isActive).toBe(true)
})
