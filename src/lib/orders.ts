export type OrderStatus = "incomplete" | "pending" | "completed" | "delivered";

export interface Order {
  orderId: string;
  createdAt: string;
  name: string;
  partnerName: string;
  whatsapp: string;
  amount: number;
  status: OrderStatus;
  receipt?: string;
}

export function generateOrderId() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  const rand = (random[0]! % 36 ** 4).toString(36).padStart(4, "0").toUpperCase();
  return `ORD-${ymd}-${rand}`;
}

export async function compressImage(file: File, maxBytes = 1_250_000): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1400 / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Unable to process receipt image");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.82, 0.72, 0.62, 0.52]) {
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error("Unable to compress receipt"))),
          "image/jpeg",
          quality,
        );
      });
      if (blob.size <= maxBytes) {
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Unable to read compressed receipt"));
          reader.readAsDataURL(blob);
        });
      }
      canvas.width = Math.max(320, Math.round(canvas.width * 0.8));
      canvas.height = Math.max(320, Math.round(canvas.height * 0.8));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    throw new Error("Receipt image is too large after compression");
  } finally {
    bitmap.close();
  }
}
