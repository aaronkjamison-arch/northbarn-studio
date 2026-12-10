import React, { useCallback, useId, useRef, useState } from 'react';
import { StatusRegion } from './StatusRegion';

export interface FormFieldIds {
  inputId: string;
  labelId: string;
  hintId: string;
  errorId: string;
}

export interface FormFieldControlProps {
  id: string;
  'aria-required'?: 'true';
  'aria-invalid'?: 'true';
  'aria-describedby'?: string;
}

export function buildFormFieldIds(fieldId: string): FormFieldIds {
  return {
    inputId: fieldId,
    labelId: `${fieldId}-label`,
    hintId: `${fieldId}-hint`,
    errorId: `${fieldId}-error`,
  };
}

export function buildFormFieldAriaProps(options: {
  fieldId: string;
  required?: boolean;
  hasHint?: boolean;
  hasError?: boolean;
}): FormFieldControlProps {
  const ids = buildFormFieldIds(options.fieldId);
  const describedByTokens: string[] = [];
  if (options.hasHint) describedByTokens.push(ids.hintId);
  if (options.hasError) describedByTokens.push(ids.errorId);

  return {
    id: ids.inputId,
    ...(options.required ? { 'aria-required': 'true' as const } : {}),
    ...(options.hasError ? { 'aria-invalid': 'true' as const } : {}),
    ...(describedByTokens.length > 0
      ? { 'aria-describedby': describedByTokens.join(' ') }
      : {}),
  };
}

export interface FormFieldProps {
  /** Deterministic input ID; falls back to React useId() when omitted. */
  id?: string;
  label: React.ReactNode;
  /** Visually hides the label with `sr-only` while keeping it programmatically linked. */
  labelHidden?: boolean;
  labelClassName?: string;
  hint?: string | null;
  hintClassName?: string;
  error?: string | null;
  errorClassName?: string;
  errorTextClassName?: string;
  required?: boolean;
  className?: string;
  children: (controlProps: FormFieldControlProps) => React.ReactNode;
}

/**
 * Shared accessible form field primitive implementing WCAG 2.2 SC 3.3.1
 * (Error Identification), SC 4.1.2 (Name, Role, Value), and SC 4.1.3 (Status
 * Messages). Always keeps the error `StatusRegion` alert pre-mounted in the
 * DOM while attaching `aria-invalid` and `aria-describedby` only when error or
 * hint text is non-empty.
 */
export const FormField: React.FC<FormFieldProps> = ({
  id,
  label,
  labelHidden = false,
  labelClassName,
  hint,
  hintClassName,
  error,
  errorClassName,
  errorTextClassName,
  required = false,
  className,
  children,
}) => {
  const generatedId = useId();
  const fieldId = id ?? `field-${generatedId}`;
  const ids = buildFormFieldIds(fieldId);

  const normalizedHint = typeof hint === 'string' ? hint.trim() : '';
  const normalizedError = typeof error === 'string' ? error.trim() : '';
  const hasHint = normalizedHint.length > 0;
  const hasError = normalizedError.length > 0;

  const controlProps = buildFormFieldAriaProps({
    fieldId,
    required,
    hasHint,
    hasError,
  });

  const resolvedLabelClass = labelHidden
    ? 'sr-only'
    : labelClassName ??
      'block text-xs font-semibold text-[var(--color-text-muted)]';

  return (
    <div className={className ?? 'space-y-1.5'}>
      <label id={ids.labelId} htmlFor={ids.inputId} className={resolvedLabelClass}>
        {label}
      </label>

      {children(controlProps)}

      {hasHint && (
        <p
          id={ids.hintId}
          className={
            hintClassName ?? 'text-[11px] text-[var(--color-text-muted)]'
          }
        >
          {normalizedHint}
        </p>
      )}

      <StatusRegion
        id={ids.errorId}
        variant="alert"
        collapseWhenEmpty
        className={errorClassName}
      >
        {hasError ? (
          <p
            className={
              errorTextClassName ??
              'text-xs font-medium text-[var(--color-status-danger-ink)]'
            }
          >
            {normalizedError}
          </p>
        ) : null}
      </StatusRegion>
    </div>
  );
};

export interface UseFieldValidationOptions<
  TElement extends HTMLElement = HTMLInputElement,
> {
  validate: (value: string) => string | null;
  inputRef?: React.RefObject<TElement | null>;
}

export interface UseFieldValidationResult<
  TElement extends HTMLElement = HTMLInputElement,
> {
  error: string | null;
  inputRef: React.RefObject<TElement | null>;
  validateOnSubmit: (value: string) => boolean;
  clearError: () => void;
  setError: (message: string | null, options?: { focus?: boolean }) => void;
}

/**
 * Lightweight local validation hook for North Barn forms.
 * Moves focus to the invalid control ONLY on explicit user submit
 * (`validateOnSubmit` or `setError(msg, { focus: true })`), never on
 * background SQLite, Drive, or worker heartbeat alerts.
 */
export function useFieldValidation<
  TElement extends HTMLElement = HTMLInputElement,
>(
  options: UseFieldValidationOptions<TElement>
): UseFieldValidationResult<TElement> {
  const internalRef = useRef<TElement | null>(null);
  const inputRef = options.inputRef ?? internalRef;
  const [error, setErrorState] = useState<string | null>(null);

  const validateRef = useRef(options.validate);
  validateRef.current = options.validate;

  const setError = useCallback(
    (message: string | null, opts?: { focus?: boolean }) => {
      setErrorState(message);
      if (message && opts?.focus) {
        inputRef.current?.focus();
      }
    },
    [inputRef]
  );

  const clearError = useCallback(() => {
    setErrorState(null);
  }, []);

  const validateOnSubmit = useCallback(
    (value: string): boolean => {
      const nextError = validateRef.current(value);
      if (nextError) {
        setErrorState(nextError);
        inputRef.current?.focus();
        return false;
      }
      setErrorState(null);
      return true;
    },
    [inputRef]
  );

  return {
    error,
    inputRef,
    validateOnSubmit,
    clearError,
    setError,
  };
}
