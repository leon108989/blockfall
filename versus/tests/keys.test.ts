import { describe, expect, it } from 'vitest';
import {
  ACTIONS, PRESETS, actionFor, activePreset, applyPreset, ctrlWarning, getBindings, keyLabel, rebind, setBinding,
} from '../client/keys';

describe('key bindings', () => {
  it('defaults to preset 1: A / D move, S rotate, Left Ctrl drop', () => {
    const b = getBindings();
    expect([b.left, b.right, b.rotate, b.hardDrop]).toEqual(['KeyA', 'KeyD', 'KeyS', 'ControlLeft']);
    expect(actionFor('ControlLeft')).toBe('hardDrop');
    expect(activePreset()).toBe(0);
  });

  it('preset 2 is U / O move, I rotate, Right Ctrl drop', () => {
    applyPreset(1);
    const b = getBindings();
    expect([b.left, b.right, b.rotate, b.hardDrop]).toEqual(['KeyU', 'KeyO', 'KeyI', 'ControlRight']);
    expect(activePreset()).toBe(1);
    applyPreset(0);
  });

  it('presets bind every action to a different key', () => {
    for (const p of PRESETS) {
      const codes = ACTIONS.map(({ action }) => p.bindings[action]);
      expect(new Set(codes).size).toBe(ACTIONS.length);
    }
  });

  it('rebinding to a key that is already used swaps the two actions', () => {
    const b = rebind(PRESETS[0].bindings, 'left', 'KeyD');
    expect(b.left).toBe('KeyD');
    expect(b.right).toBe('KeyA');
  });

  it('custom keys apply immediately and Escape cannot be bound', () => {
    expect(setBinding('rotate', 'ArrowUp')).toBe(true);
    expect(actionFor('ArrowUp')).toBe('rotate');
    expect(activePreset()).toBe(-1);
    expect(setBinding('rotate', 'Escape')).toBe(false);
    applyPreset(0);
  });

  it('warns when Ctrl is bound together with W, T or N', () => {
    expect(ctrlWarning(PRESETS[0].bindings)).toBeNull();
    expect(ctrlWarning(rebind(PRESETS[0].bindings, 'hold', 'KeyW'))).toMatch(/W/);
  });

  it('shows readable key names', () => {
    expect(['KeyA', 'ControlRight', 'ArrowLeft', 'Digit7', 'Space'].map(keyLabel))
      .toEqual(['A', 'Right Ctrl', '←', '7', 'Space']);
  });
});
