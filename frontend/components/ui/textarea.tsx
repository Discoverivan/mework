import * as React from "react"

import { cn } from "@/lib/utils"
import { controlBorderClasses } from "@/lib/control-border"
import { directPointerHover } from "@/lib/direct-pointer-hover"
import { Hint } from "@/components/ui/tooltip"

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, title, ...props }, ref) => {
  // Native caret scrolling may leave the last line's padding and frame clipped.
  const editedAtEnd = React.useRef<HTMLTextAreaElement | null>(null)
  React.useLayoutEffect(() => {
    const field = editedAtEnd.current
    editedAtEnd.current = null
    if (!field || document.activeElement !== field) return
    const body = field.closest<HTMLElement>('[data-slot="dialog-body"]')
    const composer = field.closest('[data-slot="textarea-composer"]')
    if (!body || (!composer && getComputedStyle(field).getPropertyValue("field-sizing") !== "content")) return

    const frame = composer ?? field
    const bottom = body.getBoundingClientRect().bottom - parseFloat(getComputedStyle(body).paddingBottom)
    const clipped = frame.getBoundingClientRect().bottom - bottom
    if (clipped > 0) body.scrollTop += Math.ceil(clipped)
  }, [props.value])

  return (
    <Hint content={title}>
      <textarea
        autoComplete="off"
        className={cn(
          "flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          controlBorderClasses,
          className
        )}
        ref={ref}
        {...props}
        onInput={event => {
          const field = event.currentTarget
          editedAtEnd.current = field.selectionStart === field.value.length ? field : null
          props.onInput?.(event)
        }}
        {...directPointerHover<HTMLTextAreaElement>(props)}
      />
    </Hint>
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
