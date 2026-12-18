import { SendArrowIcon } from '@/shared/components/Icons.tsx'

export interface SendButtonProps {
  onClick: () => void
  disabled?: boolean
}

export function SendButton({ onClick, disabled }: SendButtonProps) {
  return (
    <button
      aria-label="Send message"
      className="w-[34px] h-[34px] bg-chat-action hover:bg-chat-action-hover text-white rounded-full flex items-center justify-center transition-all ml-0.5 shadow-sm disabled:opacity-50"
      type="button"
      onClick={onClick}
      disabled={disabled}
    >
      <SendArrowIcon className="w-4 h-4 text-white" />
    </button>
  )
}
