import { Check, Minus, X } from "lucide-react"
import { maximumPasswordBytes, minimumPasswordLength, passwordRequirements } from "@/lib/login"

type PasswordChecklistProps = { id: string; password: string; confirmation: string }

export default function PasswordChecklist({ id, password, confirmation }: PasswordChecklistProps) {
  const rules = passwordRequirements(password)
  const items = [
    ["length", `At least ${minimumPasswordLength} characters`, rules.minimumLength],
    ["bytes", `At most ${maximumPasswordBytes} UTF-8 bytes`, rules.maximumBytes],
    ["uppercase", "An uppercase letter", rules.uppercase],
    ["lowercase", "A lowercase letter", rules.lowercase],
    ["digit", "A number", rules.digit],
    ["symbol", "A symbol such as !, @, or #", rules.symbol],
    ["match", "Passwords match", password.length > 0 && password === confirmation],
  ] as const

  return (
    <ul id={id} aria-label="Password requirements" className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs text-[var(--muted)] sm:grid-cols-2">
      {items.map(([key, label, met]) => {
        const waiting = !password
        const Icon = waiting ? Minus : met ? Check : X
        return (
          <li key={key} className="flex min-w-0 items-center gap-2 text-[var(--foreground)]">
            <Icon aria-hidden="true" size={14} className={`shrink-0 ${!waiting && met ? "text-[var(--accent)]" : "text-[var(--muted)]"}`} />
            <span className="min-w-0">{label}</span>
            <span className="sr-only">{waiting ? "Not yet checked" : met ? "Met" : "Not met"}</span>
          </li>
        )
      })}
    </ul>
  )
}
