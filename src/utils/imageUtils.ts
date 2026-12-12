/**
 * Fast client-side image compression utility for parcel photographs.
 * Resizes large camera images (typically 3-10MB) down to crisp receipt-ready
 * JPEG data URLs (~40-120KB) before form submission, dramatically accelerating
 * consignment registration, PDF receipt generation, and storage.
 */
export async function compressImageFile(
  file: File,
  maxDimension: number = 1000,
  quality: number = 0.72
): Promise<string> {
  // For very small files (<100KB), read directly without canvas overhead
  if (file.size > 0 && file.size <= 100 * 1024 && !file.type.includes('heic')) {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') resolve(reader.result);
        else reject(new Error('Failed to read image file'));
      };
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  }

  return await new Promise<string>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context unavailable');
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(objectUrl);
        resolve(compressed);
      } catch {
        URL.revokeObjectURL(objectUrl);
        // Fallback to raw FileReader if canvas encoding fails
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.readAsDataURL(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsDataURL(file);
    };

    img.src = objectUrl;
  });
}
