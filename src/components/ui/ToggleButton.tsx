import React from 'react';

type AriaCurrentToken =
  | 'page'
  | 'step'
  | 'location'
  | 'date'
  | 'time'
  | 'true';

type ToggleButtonPressedProps = {
  /** Sets `aria-pressed={pressed}` for toggle buttons. */
  pressed: boolean;
  current?: never;
};

type ToggleButtonCurrentProps = {
  /**
   * Sets `aria-current="true"` (or the given token) when active, and omits
   * `aria-current` when `false`.
   */
  current: boolean | AriaCurrentToken;
  pressed?: never;
};

type ToggleButtonBaseProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed' | 'aria-current'
> & {
  /**
   * Optional screen-reader-only context appended after visible button text
   * (WCAG 2.2 SC 2.5.3 Label in Name / Technique G208) so the computed
   * accessible name begins with the exact visible label.
   */
  srContext?: string;
};

export type ToggleButtonProps = ToggleButtonBaseProps &
  (ToggleButtonPressedProps | ToggleButtonCurrentProps);

export const ToggleButton: React.FC<ToggleButtonProps> = (props) => {
  if ('pressed' in props && props.pressed !== undefined) {
    const { pressed, srContext, children, ...rest } = props;
    const trimmedSrContext = srContext?.trim();
    return (
      <button type="button" aria-pressed={pressed} {...rest}>
        {children}
        {trimmedSrContext ? (
          <span className="sr-only"> {trimmedSrContext}</span>
        ) : null}
      </button>
    );
  }

  const { current, srContext, children, ...rest } = props;
  const trimmedSrContext = srContext?.trim();
  const ariaCurrent: AriaCurrentToken | undefined =
    current === true ? 'true' : current === false ? undefined : current;

  return (
    <button type="button" aria-current={ariaCurrent} {...rest}>
      {children}
      {trimmedSrContext ? (
        <span className="sr-only"> {trimmedSrContext}</span>
      ) : null}
    </button>
  );
};
