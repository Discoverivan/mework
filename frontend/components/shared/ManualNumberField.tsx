import { Hint } from "@/components/ui/tooltip";
import { useEffect, useState } from "react";
import { CircleAlert } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { scaleWholeNumber } from "@/lib/scaled-number";

interface ManualNumberFieldProps {
  id: string;
  label: string;
  labelledBy?: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  scale?: number;
  allowDecimals?: boolean;
  minVisibleDigits?: number;
  size?: "default" | "compact";
  disabled?: boolean;
  commitOnBlur?: boolean;
  errors: { required: string; number: string; range: string; whole?: string };
  onChange: (value: number) => void;
  onValidityChange?: (valid: boolean) => void;
}

export function ManualNumberField({ id, label, labelledBy, description, value, min, max, scale = 1, allowDecimals = false, minVisibleDigits, size = "default", disabled = false, commitOnBlur = false, errors, onChange, onValidityChange }: ManualNumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showError, setShowError] = useState(false);

  function validation(raw: string) {
    if (!raw.trim()) return errors.required;
    const pattern = allowDecimals ? /^-?\d+(?:[.,]\d+)?$/ : /^-?\d+$/;
    if (!pattern.test(raw.trim())) return errors.number;
    const number = Number(raw.trim().replace(",", ".")) * scale;
    if (!Number.isFinite(number) || number < min || number > max) return errors.range;
    return Number.isSafeInteger(scaleWholeNumber(raw, scale)) ? null : errors.whole ?? errors.number;
  }

  useEffect(() => {
    const nextError = validation(String(value));
    setDraft(null);
    setError(nextError);
    setShowError(Boolean(nextError));
    onValidityChange?.(!nextError);
    // Revalidate when the saved value, units, bounds, or localized messages change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, min, max, scale, allowDecimals, errors.required, errors.number, errors.range, errors.whole, onValidityChange]);

  function validate(raw: string, allowEmpty: boolean) {
    const nextError = validation(raw);
    setError(allowEmpty && !raw.trim() ? null : nextError);
    setShowError(Boolean(nextError) && (!allowEmpty || Boolean(raw.trim())));
    onValidityChange?.(!nextError);
    return nextError;
  }

  return <div role="group" data-slot="control-field" className="grid w-fit gap-2.5" data-disabled={disabled}>
    {!labelledBy ? <Hint content={description}><Label id={`${id}-label`} htmlFor={id} className="whitespace-nowrap">{label}</Label></Hint> : null}
    <Popover open={!disabled && showError && Boolean(error)} onOpenChange={setShowError}>
      <PopoverAnchor asChild><Input
        id={id}
        data-number-size={size}
        className={cn("app-number-field text-center tabular-nums", size === "compact" ? "h-6" : "h-9", minVisibleDigits === undefined ? "w-12" : "w-auto")}
        style={{
          minWidth: `calc(${Math.max(minVisibleDigits ?? 2, (draft ?? String(value)).length)}ch + var(--number-field-padding, 1.5rem) + 2px)`,
          width: minVisibleDigits === undefined ? undefined : `calc(${Math.max(minVisibleDigits, (draft ?? String(value)).length)}ch + var(--number-field-padding, 1.5rem) + 2px)`,
        }}
        type="text"
        inputMode={allowDecimals ? "decimal" : "numeric"}
        autoComplete="off"
        value={draft ?? String(value)}
        disabled={disabled}
        aria-labelledby={labelledBy ?? `${id}-label`}
        aria-description={error ?? description}
        aria-invalid={Boolean(error)}
        onFocus={() => setShowError(Boolean(error))}
        onChange={(event) => {
          const raw = event.currentTarget.value;
          setDraft(raw);
          if (!validate(raw, true) && !commitOnBlur) onChange(Number(raw.trim().replace(",", ".")));
        }}
        onKeyDown={(event) => {
          if (commitOnBlur && event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const raw = event.currentTarget.value;
          if (validate(raw, false)) return;
          const next = Number(raw.trim().replace(",", "."));
          if (commitOnBlur && draft !== null) onChange(next);
          if (!commitOnBlur || value === next) setDraft(null);
        }}
      /></PopoverAnchor>
      <PopoverContent role="alert" side="bottom" align="start" sideOffset={6} collisionPadding={8}
        className="flex gap-2 border-destructive/50 px-3 py-2 text-sm text-destructive"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => { if (event.target instanceof HTMLElement && event.target.id === id) event.preventDefault(); }}
      >
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{error}</span>
      </PopoverContent>
    </Popover>
  </div>;
}
