import type { Message } from '@/features/chat/types.ts'

export interface UserMessageProps {
  message: Message
}

export function UserMessage({ message }: UserMessageProps) {
  return (
    <article aria-label="Your message" className="flex justify-end w-full">
      <div className="bg-[#1e3c66] text-white text-[14px] px-4 py-2 rounded-2xl max-w-[85%] leading-relaxed select-text break-words">
        {message.content}
      </div>
    </article>
  )
}
