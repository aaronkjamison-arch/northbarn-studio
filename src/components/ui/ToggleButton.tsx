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

export type ToggleButtonProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed' | 'aria-current'
> &
  (ToggleButtonPressedProps | ToggleButtonCurrentProps);

export const ToggleButton: React.FC<ToggleButtonProps> = (props) => {
  if ('pressed' in props && props.pressed !== undefined) {
    const { pressed, children, ...rest } = props;
    return (
      <button type="button" aria-pressed={pressed} {...rest}>
        {children}
      </button>
    );
  }

  const { current, children, ...rest } = props;
  const ariaCurrent: AriaCurrentToken | undefined =
    current === true ? 'true' : current === false ? undefined : current;

  return (
    <button type="button" aria-current={ariaCurrent} {...rest}>
      {children}
    </button>
  );
};
