// Types for the `qrcode` browser build the invite popover draws with.
// The package ships no declaration file; the wall uses only toString().
declare module 'qrcode/lib/browser.js' {
  interface QRStyleOptions {
    margin?: number;
    width?: number | string;
    color?: { dark?: string; light?: string };
  }
  const QRCode: {
    toString(text: string, options: QRStyleOptions & { type: 'svg' | 'utf8' | 'terminal' }): Promise<string>;
    toCanvas(canvas: HTMLCanvasElement, text: string, options?: QRStyleOptions): Promise<void>;
  };
  export default QRCode;
  export = QRCode;
}
