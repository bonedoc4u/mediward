/** Makes a photographed slip small enough to send. */

/**
 * Compress image to ≤1200px wide, JPEG 75% — reduces a 12MP photo from ~5 MB to ~250 KB.
 * 5-second timeout guards against canvas hanging in older Android WebViews.
 */
export async function compressImageBase64(
  base64: string,
  mimeType: string,
  maxWidth = 1200,
  quality = 0.75,
): Promise<{ base64: string; mimeType: string }> {
  const safeMime = mimeType?.startsWith('image/') ? mimeType : 'image/jpeg';
  return new Promise(resolve => {
    const fallback = () => resolve({ base64, mimeType: safeMime });
    const timer = setTimeout(fallback, 5000);
    const img = new Image();
    img.onload = () => {
      clearTimeout(timer);
      try {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        if (scale === 1 && safeMime === 'image/jpeg') { resolve({ base64, mimeType: safeMime }); return; }
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve({ base64, mimeType: safeMime }); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const compressed = dataUrl.split(',')[1];
        resolve({ base64: compressed || base64, mimeType: 'image/jpeg' });
      } catch { resolve({ base64, mimeType: safeMime }); }
    };
    img.onerror = () => { clearTimeout(timer); fallback(); };
    img.src = `data:${safeMime};base64,${base64}`;
  });
}

export const readAsBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve((reader.result as string).split(',')[1] ?? (reader.result as string));
  reader.onerror = () => reject(new Error('Failed to read file'));
  reader.readAsDataURL(file);
});
