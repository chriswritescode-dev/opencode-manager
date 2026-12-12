import type { KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export const rowClassName = (mobile: boolean) =>
  cn(
    'flex w-full min-w-0 items-center gap-2 rounded-md pl-2 pr-2 text-left text-sm text-foreground outline-none transition-colors hover:bg-accent focus:bg-accent',
    mobile ? 'min-h-11 py-2' : 'py-1.5',
  )

export const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()

const menuItems = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('[role^="menuitem"]')).filter(
    (item) => !item.matches(':disabled') && item.getAttribute('aria-disabled') !== 'true',
  )

export const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
  const items = menuItems(event.currentTarget)
  if (items.length === 0) return
  const currentIndex = items.findIndex((item) => item === document.activeElement)
  const lastIndex = items.length - 1

  let nextIndex: number | null = null
  if (event.key === 'ArrowDown') {
    nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
  } else if (event.key === 'ArrowUp') {
    nextIndex = currentIndex < 0 ? lastIndex : (currentIndex + items.length - 1) % items.length
  } else if (event.key === 'Home') {
    nextIndex = 0
  } else if (event.key === 'End') {
    nextIndex = lastIndex
  }

  if (nextIndex === null) return
  event.preventDefault()
  items[nextIndex]?.focus()
}
