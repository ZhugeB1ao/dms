import { env } from '@/config/env.ts'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import axios from 'axios'
import { Link, Navigate, useLocation } from 'react-router'
import Button from '@/shared/components/Button.tsx'
import { authApi } from '@/features/auth/api/authApi.ts'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { safeDestination } from '@/app/router/access.ts'

export type AccountPageMode = 'login' | 'forgot' | 'change'

function getAutoComplete(name: string, type: string) {
  if (name === 'username') return 'username'
  if (type === 'email') return 'email'
  if (name === 'newPassword' || name === 'confirmPassword')
    return 'new-password'
  return 'current-password'
}

export default function AccountPage({ mode }: { mode: AccountPageMode }) {
  const auth = useAuth()
  const location = useLocation()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const busy = useRef(false)
  const formRef = useRef<HTMLFormElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => requestRef.current?.abort(), [])

  const title = {
    login: 'Log in',
    forgot: 'Forgot password',
    change: 'Change password',
  }[mode]

  const fromState = (location.state as { from?: unknown } | null)?.from
  const notice =
    (location.state as { notice?: string } | null)?.notice ?? auth.sessionNotice

  if (mode === 'login' && auth.status === 'authenticated')
    return <Navigate replace to={safeDestination(fromState, auth.user)} />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form))
    const next: Record<string, string> = {}
    for (const input of form.querySelectorAll('input')) {
      if (!input.validity.valid)
        next[input.name] = input.validity.valueMissing
          ? 'This field is required.'
          : 'Enter a valid value.'
    }
    if (mode === 'change' && values.newPassword !== values.confirmPassword)
      next.confirmPassword = 'Passwords do not match.'
    setErrors(next)
    setMessage('')
    if (Object.keys(next).length) {
      const firstField = form.elements.namedItem(Object.keys(next)[0])
      if (firstField instanceof HTMLElement) firstField.focus()
      return
    }
    busy.current = true
    setPending(true)
    const controller = new AbortController()
    requestRef.current = controller
    try {
      if (mode === 'login') await auth.login(values, controller.signal)
      else if (mode === 'forgot') {
        await authApi.forgot({ email: values.email }, controller.signal)
        setMessage(
          'If an account exists for this email, recovery instructions will be sent. This demo does not send real emails.',
        )
      } else {
        await authApi.change(
          {
            currentPassword: values.currentPassword,
            newPassword: values.newPassword,
          },
          controller.signal,
        )
        await auth.logout('passwordChanged')
      }
      form.reset()
    } catch (error) {
      if (controller.signal.aborted) return
      const data = axios.isAxiosError(error) ? error.response?.data : undefined
      const status = axios.isAxiosError(error)
        ? error.response?.status
        : undefined
      setErrors(data?.fieldErrors || {})
      setMessage(
        // auth-service answers a deactivated account with "Account has been unactivated!"
        mode === 'login' && status === 403
          ? 'This account has been deactivated. Please contact an administrator.'
          : data?.message || 'Unable to connect. Please try again.',
      )
    } finally {
      busy.current = false
      if (!controller.signal.aborted) setPending(false)
    }
  }

  const fields: Array<[string, string, string]> =
    mode === 'forgot'
      ? [['email', 'Email', 'email']]
      : mode === 'login'
        ? [
            ['username', 'Username', 'text'],
            ['password', 'Password', 'password'],
          ]
        : [
            ['currentPassword', 'Current password', 'password'],
            ['newPassword', 'New password', 'password'],
            ['confirmPassword', 'Confirm password', 'password'],
          ]

  return (
    <section className="account-page" aria-labelledby="account-title">
      <h1 id="account-title" className="mt-3 text-2xl">
        {title}
      </h1>
      {mode === 'login' && (
        <>
          {notice === 'expired' && (
            <p role="alert" className="mt-4">
              Your session has expired. Please log in again.
            </p>
          )}
          {notice === 'passwordChanged' && (
            <p role="status" className="mt-4">
              Password changed successfully. Please log in again.
            </p>
          )}
        </>
      )}
      {mode === 'forgot' && !env.mockEnabled ? (
        <p className="my-6 text-sm leading-relaxed">
          Contact your administrator to reset your password. Give them your
          username or work email so they can locate your account.
        </p>
      ) : (
        <form
          ref={formRef}
          onSubmit={submit}
          noValidate
          className="mt-7 flex flex-col gap-5"
        >
          {fields.map(([name, label, type]) => (
            <div key={name}>
              <label className="field-label" htmlFor={name}>
                {label}
              </label>
              <input
                id={name}
                name={name}
                type={type}
                required
                minLength={name === 'newPassword' ? 8 : undefined}
                maxLength={
                  type === 'password' ? 128 : name === 'username' ? 50 : 254
                }
                autoComplete={getAutoComplete(name, type)}
                autoCapitalize={name === 'username' ? 'none' : undefined}
                spellCheck={false}
                aria-invalid={Boolean(errors[name])}
                aria-describedby={errors[name] ? `${name}-error` : undefined}
              />
              {errors[name] ? (
                <p className="field-error" id={`${name}-error`} role="alert">
                  {errors[name]}
                </p>
              ) : null}
            </div>
          ))}
          <Button type="submit" disabled={pending}>
            {pending ? 'Processing…' : title}
          </Button>
          <p role="status" className="text-sm text-muted">
            {message}
          </p>
        </form>
      )}
      {mode === 'login' ? (
        <Link className="text-link" to="/forgot-password">
          Forgot password?
        </Link>
      ) : mode === 'forgot' ? (
        <Link className="text-link" to="/login">
          Back to log in
        </Link>
      ) : null}
    </section>
  )
}
