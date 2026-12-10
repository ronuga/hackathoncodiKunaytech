const SIDE = 256;
const MAX_BYTES = 60 * 1024;

export async function prepareLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Elije una imajen (PNG, JPG o WebP).');
  if (file.size > 15 * 1024 * 1024) throw new Error('La imajen peza mas de 15 MB.');

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('No pudimos habrir esa imajen. Prueba con PNG o JPG.');
  }

  for (const side of [SIDE, 192, 128]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.9, 0.75, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', quality),
      );
      if (blob && blob.size <= MAX_BYTES) {
        bitmap.close();
        return toDataUrl(blob);
      }
      if (blob?.type !== 'image/webp') break;
    }
  }
  bitmap.close();
  throw new Error('La imajen es muy pezada. Prueba con una mas sencilla.');
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No pudimos leer la imajen.'));
    reader.readAsDataURL(blob);
  });
}
