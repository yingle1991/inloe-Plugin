declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ReactNode } from 'react';

  export function Menu(props: {
    open: boolean;
    anchor: ReactNode;
    children?: ReactNode;
    onClose: () => void;
    side?: 'bottom' | 'top' | 'right';
    align?: 'start' | 'end';
    portal?: boolean;
    autoFocus?: boolean;
    minWidthFromAnchor?: boolean;
    className?: string;
    listClassName?: string;
  }): ReactNode;

  export function MenuItemButton(props: {
    children: ReactNode;
    icon?: ReactNode;
    danger?: boolean;
    separatorBefore?: boolean;
    disabled?: boolean;
    onSelect: () => void;
  }): ReactNode;
}
