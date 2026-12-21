import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { aiSubmitKeys, aiSubmitShortcut, handleAiSubmit } from "@/lib/ai-submit";
import { directPointerHover } from "@/lib/direct-pointer-hover";
import { cn } from "@/lib/utils";

const needsGridSizing = typeof CSS === "undefined" || !CSS.supports?.("field-sizing", "content");

type Props = Omit<ComponentProps<typeof Textarea>, "value" | "onKeyDown"> & {
  value: string;
  action: {
    label: string;
    icon: ReactNode;
    iconOnly?: boolean;
    disabled: boolean;
    onClick: () => void;
  };
};

export function ActionTextarea({ action, className, value, ...props }: Props) {
  const disabled = props.disabled || action.disabled || !value.trim();

  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const actionRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    const button = actionRef.current;
    const mirror = mirrorRef.current;
    if (!field || !button || !mirror) return;

    // A textarea exposes no line boxes. Older WebViews also use this layer
    // to size the shared grid row, so leave its contents in place there.
    const measure = () => {
      field.parentElement?.style.setProperty("--action-width", `${button.offsetWidth}px`);
      let overlaps = false;
      if (value && field.clientWidth) {
        if (!needsGridSizing) {
          mirror.style.width = `${field.clientWidth}px`;
          mirror.textContent = value.endsWith("\n") ? value + "\u200b" : value;
        }
        mirror.scrollTop = field.scrollTop;
        mirror.scrollLeft = field.scrollLeft;
        const range = document.createRange();
        range.selectNodeContents(mirror);
        // Only the icon is painted inside the larger transparent hit target.
        const target = action.iconOnly ? button.querySelector("svg") ?? button : button;
        const bounds = target.getBoundingClientRect();
        overlaps = Array.from(range.getClientRects()).some(line =>
          line.width > 0 && line.right > bounds.left && line.left < bounds.right &&
          line.bottom > bounds.top && line.top < bounds.bottom
        );
        if (!needsGridSizing) mirror.textContent = "";
      }
      button.toggleAttribute("data-overlap", overlaps);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(field);
    observer?.observe(button);
    field.addEventListener("scroll", measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer?.disconnect();
      field.removeEventListener("scroll", measure);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [value, action.iconOnly]);

  const textLayout = cn("px-3 py-2.5 text-sm leading-5 whitespace-pre-wrap [overflow-wrap:break-word]",
    needsGridSizing && "col-start-1 row-start-1 min-w-0 self-stretch",
    !value && props.placeholder && "pr-[calc(var(--action-width)+12px)]");
  return <div data-slot="textarea-composer" className={cn("relative rounded-md border border-input bg-card", needsGridSizing && "grid grid-cols-1", className)} {...directPointerHover<HTMLDivElement>({})}>
    <Textarea
      {...props}
      ref={fieldRef}
      value={value}
      rows={1}
      className={cn(textLayout, !needsGridSizing && "[field-sizing:content]", "block min-h-10 min-w-0 resize-none rounded-none border-0! bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0")}
      onKeyDown={event => handleAiSubmit(event, disabled, action.onClick)}
    />
    <div ref={mirrorRef} aria-hidden="true" className={cn(textLayout, "invisible pointer-events-none overflow-hidden", !needsGridSizing && "absolute inset-0")}>
      {needsGridSizing ? (value || props.placeholder || "") + "\u200b" : null}
    </div>
    <div ref={actionRef} data-slot="textarea-action" className="absolute bottom-1 right-1 flex transition-opacity data-[overlap]:opacity-20 hover:opacity-100! has-[:focus-visible]:opacity-100!">
      <Button
        type="button"
        size={action.iconOnly ? "icon" : "sm"}
        variant={action.iconOnly ? "ghost" : "outline"}
        className={action.iconOnly ? "size-8 border-0! bg-transparent!" : undefined}
        actionTone="neutral"
        aria-label={action.label}
        aria-keyshortcuts={aiSubmitKeys}
        title={`${action.label} (${aiSubmitShortcut})`}
        disabled={disabled}
        onClick={action.onClick}
      >
        {action.icon}
        {!action.iconOnly && action.label}
      </Button>
    </div>
  </div>;
}
