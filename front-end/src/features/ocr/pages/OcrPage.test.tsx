import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'

it('lists scanned attachments, filters by status & keyword, runs OCR to completion, and views text', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/ocr', 'admin')

  const table = await screen.findByRole('table')
  expect(
    await within(table).findByRole('link', { name: 'Internal document 90' }),
  ).toBeVisible()
  expect(screen.getByText('90 files')).toBeVisible()

  // Trigger on-demand OCR for row 90 and poll to DONE
  const row90 = within(table)
    .getByRole('link', { name: 'Internal document 90' })
    .closest('tr')!
  await user.click(within(row90).getByRole('button', { name: 'Run OCR' }))
  expect(
    await within(row90).findByRole('progressbar', {
      name: /OCR progress for Sample document\.pdf/,
    }),
  ).toBeInTheDocument()

  await within(row90).findByRole(
    'button',
    { name: 'View text' },
    { timeout: 3500 },
  )
  await user.click(within(row90).getByRole('button', { name: 'View text' }))

  const dialog = within(
    await screen.findByRole('dialog', { name: /Sample document\.pdf/ }),
  )
  expect(
    await dialog.findByText(/Extracted OCR text from Sample document\.pdf/),
  ).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Close' }))

  // Filter by FAILED
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by OCR status' }),
    'FAILED',
  )
  await screen.findByText('1 file')
  expect(screen.getByText('Corrupted PDF page stream')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Retry OCR' })).toBeEnabled()

  // Clear filters and search by keyword matching DONE OCR text
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  await screen.findByText('90 files')
  await user.type(
    screen.getByRole('searchbox', { name: 'Search scanned attachments' }),
    'scholarship',
  )
  await screen.findByText('1 file')
  expect(
    within(screen.getByRole('table')).getByRole('link', {
      name: 'Incoming document 1',
    }),
  ).toBeVisible()
})

it('shows an error alert and supports Retry when the OCR list API fails', async () => {
  documentServer.use(
    http.get('/api/documents/ocr-attachments', () =>
      HttpResponse.json(
        { message: 'OCR service unavailable' },
        { status: 503 },
      ),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/ocr', 'admin')

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Unable to complete the request. Try again.')

  documentServer.resetHandlers()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('90 files')).toBeVisible()
})
