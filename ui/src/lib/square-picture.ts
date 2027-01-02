/**
 * The middle of a picture as a small square file. Drawing it again also drops
 * what a camera writes in the file, such as the place where it was taken.
 */
export async function squarePicture(file: File, side = 512): Promise<File> {
  const unreadable = () => new Error("The browser cannot open this file as a picture. Try a PNG or JPEG.");
  const bitmap = await createImageBitmap(file).catch(() => { throw unreadable(); });
  const crop = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  canvas.getContext("2d")?.drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, side, side);
  bitmap.close();
  // A browser that cannot write WebP gives a PNG.
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
  if (!blob) throw unreadable();
  return new File([blob], `photo.${blob.type.split("/")[1]}`, { type: blob.type });
}
