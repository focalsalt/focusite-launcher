/**
 * Puts the image at `src` on the clipboard as a PNG (the one image type every webview accepts), re-encoding other
 * formats. The clipboard item takes the promise, so the user-gesture window is not lost while the file is read.
 */
export async function copyImageToClipboard(src: string): Promise<void> {
  const png = async (): Promise<Blob> => {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`image request failed: ${res.status}`);
    const bitmap = await createImageBitmap(await res.blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("image encode failed"))), "image/png"),
    );
  };
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
}
