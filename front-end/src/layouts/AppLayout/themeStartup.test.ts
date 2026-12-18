import { afterEach, expect, it } from 'vitest'
import indexHtml from '../../../index.html?raw'

const page = new DOMParser().parseFromString(indexHtml, 'text/html')

/** Applies index.html the way a browser does before React mounts. */
function boot() {
  document.documentElement.dataset.theme = page.documentElement.dataset.theme
  const meta = page.querySelector('meta[name="theme-color"]')!.cloneNode()
  document.head.append(meta)
  new Function(page.querySelector('head script')!.textContent!)()
  return (meta as HTMLMetaElement).content
}

afterEach(() => {
  localStorage.removeItem('dms.theme')
  delete document.documentElement.dataset.theme
  document.querySelector('meta[name="theme-color"]')?.remove()
})

it('starts in light mode when nothing was saved', () => {
  expect(boot()).toBe('#ffffff')
  expect(document.documentElement.dataset.theme).toBe('light')
})

it('restores a saved dark choice', () => {
  localStorage.setItem('dms.theme', 'dark')
  expect(boot()).toBe('#000000')
  expect(document.documentElement.dataset.theme).toBe('dark')
})
