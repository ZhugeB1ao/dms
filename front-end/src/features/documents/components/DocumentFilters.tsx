import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import Button from '@/shared/components/Button.tsx'
import Select from '@/shared/components/Select.tsx'
import { crudFilterClassName } from '@/shared/components/crudStyles.ts'
import { useFetch } from '@/shared/hooks/useFetch.ts'

const loadFilterOptions = (signal: AbortSignal) =>
  Promise.all([
    categoryApi.listActive('DOC_TYPE', signal),
    departmentApi.listActive(signal),
  ]).then(([types, departments]) => ({ types, departments }))

/** Document type and department selects, meant for `CrudToolbar.extraFilters`. */
export default function DocumentFilters({
  documentTypeId,
  departmentId,
  onChange,
}: {
  documentTypeId?: number
  departmentId?: number
  onChange: (key: 'documentTypeId' | 'departmentId', value: string) => void
}) {
  const options = useFetch(loadFilterOptions)
  return (
    <>
      <Select
        aria-label="Filter by type"
        className={crudFilterClassName}
        disabled={!options.data}
        value={documentTypeId ?? ''}
        onChange={(e) => onChange('documentTypeId', e.target.value)}
      >
        <option value="">All document types</option>
        {documentTypeId &&
          !options.data?.types.some(
            (option) => option.id === documentTypeId,
          ) && (
            <option value={documentTypeId}>
              Unavailable type (#{documentTypeId})
            </option>
          )}
        {options.data?.types.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Filter by department"
        className={crudFilterClassName}
        disabled={!options.data}
        value={departmentId ?? ''}
        onChange={(e) => onChange('departmentId', e.target.value)}
      >
        <option value="">All departments</option>
        {departmentId &&
          !options.data?.departments.some(
            (option) => option.id === departmentId,
          ) && (
            <option value={departmentId}>
              Unavailable department (#{departmentId})
            </option>
          )}
        {options.data?.departments.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </Select>
      {options.error !== undefined && (
        <p role="alert" className="w-full">
          Unable to load filter options.{' '}
          <Button onClick={options.retry}>Retry filters</Button>
        </p>
      )}
    </>
  )
}
