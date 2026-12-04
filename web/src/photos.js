// Shrinks a photo in the browser to a JPEG under the size limit, so uploads
// are fast on mobile data and the server never has to process large files.
// Re-encoding through a canvas also drops EXIF metadata (including GPS).
export async function prepareJpeg(file, maxBytes, maxSide = 1600) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();

  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
    if (blob.size <= maxBytes * 0.95) {
      const data = await blobToBase64(blob);
      return { type: 'image/jpeg', data, preview: URL.createObjectURL(blob) };
    }
  }
  throw new Error('Снимката е твърде голяма.');
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
