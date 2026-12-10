import qrcode from 'qrcode-generator';

export interface QrMatrix {
  size: number;
  path: string;
  isDark(row: number, col: number): boolean;
}

export function qrMatrix(text: string): QrMatrix {
  const utf8 = Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(
    '',
  );
  const qr = qrcode(0, 'H');
  qr.addData(utf8, 'Byte');
  qr.make();

  const size = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (qr.isDark(row, col)) path += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { size, path, isDark: (row, col) => qr.isDark(row, col) };
}

const CREDIT_HEIGHT = 56;
const CREDIT_LOGO_HEIGHT = 28;

function drawCredit(ctx: CanvasRenderingContext2D, logo: HTMLImageElement, side: number): void {
  const text = 'Generado con';
  const gap = 10;
  const logoWidth = (logo.width / logo.height) * CREDIT_LOGO_HEIGHT;
  ctx.font = '600 22px Urbanist, sans-serif';
  ctx.fillStyle = '#5c625f';
  ctx.textBaseline = 'middle';
  const textWidth = ctx.measureText(text).width;
  const left = (side - textWidth - gap - logoWidth) / 2;
  const middle = side + CREDIT_LOGO_HEIGHT / 2;
  ctx.fillText(text, left, middle);
  ctx.drawImage(logo, left + textWidth + gap, side, logoWidth, CREDIT_LOGO_HEIGHT);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

export async function qrPng(matrix: QrMatrix, pixels = 720): Promise<Blob> {
  const margin = 4;
  const total = matrix.size + margin * 2;
  const cell = Math.floor(pixels / total);
  const side = cell * total;
  const logo = await loadImage('/pey.svg');
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = logo ? side + CREDIT_HEIGHT : side;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Sin canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0b0d0c';
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (matrix.isDark(row, col)) {
        ctx.fillRect((col + margin) * cell, (row + margin) * cell, cell, cell);
      }
    }
  }
  if (logo) drawCredit(ctx, logo, side);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Sin imajen'))), 'image/png'),
  );
}
