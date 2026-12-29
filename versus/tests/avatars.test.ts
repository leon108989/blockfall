import { describe, expect, it } from 'vitest';
import { AVATAR_EMOJIS, MAX_IMAGE_AVATAR, cleanAvatar, initialOf, letterColor } from '../shared/avatars';

describe('avatars', () => {
  it('uses the first character of the name as the default', () => {
    expect(initialOf('alice')).toBe('A');
    expect(initialOf('  émile')).toBe('É');
    expect(initialOf('112')).toBe('1');
    expect(initialOf('😎cool')).toBe('😎');
    expect(initialOf('')).toBe('?');
  });

  it('gives each name a stable colour', () => {
    expect(letterColor('Alice')).toBe(letterColor('Alice'));
    expect(letterColor('Alice')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('accepts listed emoji and small images, rejects anything else', () => {
    expect(cleanAvatar(AVATAR_EMOJIS[0])).toBe(AVATAR_EMOJIS[0]);
    const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    expect(cleanAvatar(img)).toBe(img);
    expect(cleanAvatar('data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_AVATAR))).toBe('');
    expect(cleanAvatar('data:text/html;base64,PHNjcmlwdD4=')).toBe('');
    expect(cleanAvatar('<img src=x onerror=alert(1)>')).toBe('');
    expect(cleanAvatar('🍕')).toBe(''); // not in the list
    expect(cleanAvatar(42)).toBe('');
  });
});
