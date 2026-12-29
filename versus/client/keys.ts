/** Rebindable keyboard controls, saved in the browser. */

export type Action = 'left' | 'right' | 'rotate' | 'hardDrop' | 'softDrop' | 'rotateBack' | 'hold';
export type Bindings = Record<Action, string>; // action -> KeyboardEvent.code

export const ACTIONS: ReadonlyArray<{ action: Action; label: string }> = [
  { action: 'left', label: 'Move left' },
  { action: 'right', label: 'Move right' },
  { action: 'rotate', label: 'Rotate' },
  { action: 'hardDrop', label: 'Drop' },
  { action: 'softDrop', label: 'Soft drop' },
  { action: 'rotateBack', label: 'Rotate back' },
  { action: 'hold', label: 'Hold' },
];

export const PRESETS: ReadonlyArray<{ name: string; bindings: Bindings }> = [
  {
    name: 'Preset 1: A D S + Left Ctrl',
    bindings: {
      left: 'KeyA', right: 'KeyD', rotate: 'KeyS', hardDrop: 'ControlLeft',
      softDrop: 'KeyX', rotateBack: 'KeyZ', hold: 'KeyC',
    },
  },
  {
    name: 'Preset 2: U O I + Right Ctrl',
    bindings: {
      left: 'KeyU', right: 'KeyO', rotate: 'KeyI', hardDrop: 'ControlRight',
      softDrop: 'KeyK', rotateBack: 'KeyJ', hold: 'KeyL',
    },
  },
];

/** Keys that can't be bound: Escape opens the menu and cancels key capture. */
export const RESERVED = new Set(['Escape']);
/** Browsers never let a page block Ctrl+W/T/N, so these clash with a Ctrl key binding. */
const CTRL_UNSAFE = new Set(['KeyW', 'KeyT', 'KeyN']);

const STORAGE_KEY = 'versus.keys';
const storage = typeof localStorage === 'undefined' ? null : localStorage;

let current: Bindings = load();

function load(): Bindings {
  const fallback = { ...PRESETS[0].bindings };
  try {
    const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null') as Partial<Bindings> | null;
    if (!saved) return fallback;
    const merged = { ...fallback };
    for (const { action } of ACTIONS) {
      if (typeof saved[action] === 'string') merged[action] = saved[action]!;
    }
    return merged;
  } catch {
    return fallback;
  }
}

function save(): void {
  storage?.setItem(STORAGE_KEY, JSON.stringify(current));
}

/** Replaces the bindings with ones saved in the player's account (null = the default keys). */
export function importBindings(saved: Partial<Record<string, string>> | null): void {
  const next = { ...PRESETS[0].bindings };
  for (const { action } of ACTIONS) {
    const code = saved?.[action];
    if (typeof code === 'string' && !RESERVED.has(code)) next[action] = code;
  }
  current = next;
  save();
}

export function getBindings(): Readonly<Bindings> {
  return current;
}

export function actionFor(code: string): Action | null {
  for (const { action } of ACTIONS) if (current[action] === code) return action;
  return null;
}

export function applyPreset(index: number): void {
  current = { ...PRESETS[index].bindings };
  save();
}

/**
 * Binds `code` to `action`. If another action already used that key,
 * the two actions swap keys so nothing is left unbound.
 */
export function setBinding(action: Action, code: string): boolean {
  if (RESERVED.has(code)) return false;
  current = rebind(current, action, code);
  save();
  return true;
}

export function rebind(b: Bindings, action: Action, code: string): Bindings {
  const next = { ...b };
  const other = ACTIONS.find(({ action: a }) => a !== action && b[a] === code);
  if (other) next[other.action] = b[action];
  next[action] = code;
  return next;
}

/** Index of the preset matching the current keys, or -1 for a custom layout. */
export function activePreset(): number {
  return PRESETS.findIndex((p) => ACTIONS.every(({ action }) => p.bindings[action] === current[action]));
}

/** Warning text when a Ctrl binding is combined with keys the browser won't release. */
export function ctrlWarning(b: Bindings = current): string | null {
  const codes = Object.values(b);
  if (!codes.some((c) => c.startsWith('Control'))) return null;
  const bad = codes.filter((c) => CTRL_UNSAFE.has(c));
  if (bad.length === 0) return null;
  return `Ctrl is one of your keys, so ${bad.map(keyLabel).join(', ')} may trigger browser shortcuts (Ctrl+W closes the tab). Pick a different key.`;
}

const NAMED: Record<string, string> = {
  ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  AltLeft: 'Left Alt', AltRight: 'Right Alt', MetaLeft: 'Left Win', MetaRight: 'Right Win',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', Enter: 'Enter',
  Backspace: 'Backspace', Tab: 'Tab', CapsLock: 'Caps Lock', Semicolon: ';', Quote: "'", Comma: ',',
  Period: '.', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=',
  Backquote: '`',
};

export function keyLabel(code: string): string {
  if (NAMED[code]) return NAMED[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}
