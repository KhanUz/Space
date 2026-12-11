// The invite code as an image: a scannable QR a second phone can scan.
// The `qrcode` browser build's SVG renderer makes the picture without
// touching the DOM canvas.
import QRCode from 'qrcode/lib/browser.js';

/** The code as a `data:` image source, or an empty string when it fails. */
export async function inviteQr(code: string): Promise<string> {
  try {
    const svg = await QRCode.toString(`todaywall:invite:${code}`, {
      type: 'svg', margin: 1, width: 168,
      color: { dark: '#1b1f24', light: '#ffffff' },
    });
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  } catch {
    return ''; // The text code beside it still carries the invite.
  }
}
