import React, { useRef } from 'react';
import { useDialogA11y } from '../../hooks/useDialogA11y';

type ModalDialogAccessibleName =
  | { ariaLabelledBy: string; ariaLabel?: never }
  | { ariaLabel: string; ariaLabelledBy?: never };

export type ModalDialogProps = ModalDialogAccessibleName & {
  open: boolean;
  onClose: () => void;
  canClose?: boolean;
  backdropClassName?: string;
  panelClassName?: string;
  children?: React.ReactNode;
};

const DEFAULT_BACKDROP_CLASS_NAME =
  'fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';

export function shouldDismissModalOnBackdropClick(
  canClose: boolean,
  target: unknown,
  currentTarget: unknown,
  pointerStartedOnBackdrop = true
): boolean {
  return canClose && pointerStartedOnBackdrop && target === currentTarget;
}

/**
 * Shared accessible modal dialog primitive backed by `useDialogA11y`.
 * Enforces an accessible name (`ariaLabelledBy` or `ariaLabel`) at compile
 * time, traps Tab navigation, restores trigger focus on close, and respects
 * `canClose` for both Escape and backdrop-click dismissal.
 */
const ModalDialogImpl: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  canClose = true,
  ariaLabelledBy,
  ariaLabel,
  backdropClassName = DEFAULT_BACKDROP_CLASS_NAME,
  panelClassName = '',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pointerDownOnBackdropRef = useRef(false);

  useDialogA11y({
    open,
    onClose,
    containerRef,
    canClose,
  });

  if (!open) {
    return null;
  }

  return (
    <div
      className={backdropClassName}
      onPointerDown={(event) => {
        pointerDownOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onMouseDown={(event) => {
        pointerDownOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const pointerStartedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (
          shouldDismissModalOnBackdropClick(
            canClose,
            event.target,
            event.currentTarget,
            pointerStartedOnBackdrop
          )
        ) {
          onClose();
        }
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabel}
        tabIndex={-1}
        className={panelClassName}
      >
        {children}
      </div>
    </div>
  );
};

export const ModalDialog = React.memo(ModalDialogImpl);
ModalDialog.displayName = 'ModalDialog';
