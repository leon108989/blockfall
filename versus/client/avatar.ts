import { initialOf, isImageAvatar, letterColor } from '../shared/avatars';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** HTML for a round avatar: uploaded image, emoji, or the name's first character. */
export function avatarHtml(name: string, avatar: string, size = 28): string {
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.5)}px`;
  if (isImageAvatar(avatar)) return `<img class="avatar" style="${style}" src="${esc(avatar)}" alt="" />`;
  if (avatar) return `<span class="avatar emoji" style="${style};font-size:${Math.round(size * 0.62)}px">${esc(avatar)}</span>`;
  return `<span class="avatar" style="${style};background:${letterColor(name)}">${esc(initialOf(name))}</span>`;
}

const images = new Map<string, HTMLImageElement>();

/** Draws a round avatar on a canvas, centred on (cx, cy). */
export function drawAvatar(
  ctx: CanvasRenderingContext2D, name: string, avatar: string, cx: number, cy: number, size: number,
): void {
  const r = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (isImageAvatar(avatar)) {
    let img = images.get(avatar);
    if (!img) {
      img = new Image();
      img.src = avatar;
      images.set(avatar, img);
    }
    ctx.fillStyle = '#35373d';
    ctx.fill();
    if (img.complete && img.naturalWidth > 0) {
      ctx.clip();
      ctx.drawImage(img, cx - r, cy - r, size, size);
    }
  } else {
    ctx.fillStyle = avatar ? '#35373d' : letterColor(name);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(size * (avatar ? 0.62 : 0.5))}px "Segoe UI", "Segoe UI Emoji", system-ui, sans-serif`;
    ctx.fillText(avatar || initialOf(name), cx, cy + size * 0.04);
  }
  ctx.restore();
}

/** Crops an uploaded picture to a centred square and shrinks it to a small JPEG data URL. */
export function shrinkImage(file: File, size = 96): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not a picture.'));
    };
    img.src = url;
  });
}
