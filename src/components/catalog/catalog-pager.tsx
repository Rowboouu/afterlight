"use client"

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, type LucideIcon } from "lucide-react"
import { Dropdown } from "@/components/ui/dropdown"

function PageButton({ icon: Icon, label, disabled, onClick }: {
  icon: LucideIcon
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return <button className="catalog-button catalog-button--small catalog-pager__arrow" type="button"
    aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <Icon size={16} aria-hidden="true" />
  </button>
}

export function CatalogPager({ label, pageLabel, page, firstPage, lastPage, hasNext, options, onChange, className }: {
  label: string
  pageLabel: string
  page: number
  firstPage: number
  lastPage?: number
  hasNext?: boolean
  options: { value: number; label: string }[]
  onChange: (page: number) => void
  className?: string
}) {
  const target = pageLabel.toLowerCase()
  const atStart = page <= firstPage
  const canGoForward = hasNext ?? (lastPage !== undefined && page < lastPage)

  return <nav aria-label={label} className={`catalog-pager mx-auto mt-4 flex w-fit max-w-full items-stretch gap-px${className ? ` ${className}` : ""}`}>
    <PageButton icon={ChevronsLeft} label={`First ${target}`} disabled={atStart} onClick={() => onChange(firstPage)} />
    <PageButton icon={ChevronLeft} label={`Previous ${target}`} disabled={atStart} onClick={() => onChange(page - 1)} />
    <Dropdown label={pageLabel} value={page} options={options} onChange={onChange} disabled={options.length < 2}
      className="catalog-button catalog-button--small catalog-pager__select" />
    <PageButton icon={ChevronRight} label={`Next ${target}`} disabled={!canGoForward} onClick={() => onChange(page + 1)} />
    <PageButton icon={ChevronsRight} label={`Last ${target}`} disabled={lastPage === undefined || page === lastPage}
      onClick={() => { if (lastPage !== undefined) onChange(lastPage) }} />
  </nav>
}
