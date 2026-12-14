import { useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'

/**
 * "Back to overview" for a page opened from an Overview card, `fallback`
 * otherwise. The history state is read once, on mount: lists rewrite their URL
 * and drop it.
 */
export default function OverviewBackLink({
  fallback = null,
}: {
  fallback?: ReactNode
}) {
  const { state } = useLocation()
  const [fromOverview] = useState(() => state?.fromOverview === true)

  return fromOverview ? (
    <Link
      className="button button--secondary !rounded-full inline-flex"
      to="/dashboard"
    >
      <span aria-hidden="true">← </span>Back to overview
    </Link>
  ) : (
    fallback
  )
}
