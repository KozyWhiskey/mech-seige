import { useEffect, useRef } from 'react';
import type { BindAction } from '../store';

type Handlers = Partial<Record<BindAction, (repeat: boolean) => void>>;

/**
 * Binds keyboard actions from the player's keymap.
 *
 * Ignores events originating in text inputs so typing a preset name never
 * fires a weapon.
 */
export function useKeybinds(
  binds: Record<BindAction, string>,
  handlers: Handlers,
  active = true,
): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!active) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && isTextEntry(target)) return;

      for (const [action, code] of Object.entries(binds) as [BindAction, string][]) {
        if (!code || code !== e.code) continue;
        const handler = ref.current[action];
        if (!handler) continue;
        e.preventDefault();
        handler(e.repeat);
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [binds, active]);
}

function isTextEntry(el: HTMLElement): boolean {
  const tag = el.tagName;
  return (
    tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
  );
}

/** Human-readable name for a KeyboardEvent.code, for the keybind editor. */
export function keyLabel(code: string): string {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  if (code.startsWith('Arrow')) return `${code.slice(5)} arrow`;
  const named: Record<string, string> = {
    Space: 'Space',
    Escape: 'Esc',
    Tab: 'Tab',
    ShiftLeft: 'L Shift',
    ShiftRight: 'R Shift',
    ControlLeft: 'L Ctrl',
    ControlRight: 'R Ctrl',
    AltLeft: 'L Alt',
    AltRight: 'R Alt',
    Enter: 'Enter',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
  };
  return named[code] ?? code;
}
