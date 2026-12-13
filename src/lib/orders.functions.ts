import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CONFIG } from "@/lib/config";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const OWNER_EMAIL = "hadesarchie@gmail.com";
const receiptBucket = "order-receipts";
const egyptianPhone = z
  .string()
  .trim()
  .regex(/^01[0125][0-9]{8}$/);
const orderIdSchema = z.string().regex(/^ORD-\d{8}-[A-Z0-9]{4}$/);
const draftInput = z.object({
  orderId: orderIdSchema,
  name: z.string().trim().max(100),
  partnerName: z.string().trim().max(100),
  whatsapp: z.string().trim().max(20),
});
const checkoutInput = z.object({
  orderId: orderIdSchema,
  name: z.string().trim().min(1).max(100),
  partnerName: z.string().trim().min(1).max(100),
  whatsapp: egyptianPhone,
  receipt: z
    .string()
    .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
    .max(1_800_000),
});

function orderRow(
  data: {
    orderId: string;
    name: string;
    partnerName: string;
    whatsapp: string;
    receiptPath?: string;
  },
  status: "incomplete" | "pending",
) {
  return {
    order_id: data.orderId,
    name: data.name,
    partner_name: data.partnerName,
    whatsapp: data.whatsapp,
    amount: CONFIG.PRICE_EGP,
    status,
    receipt: null,
    receipt_path: data.receiptPath ?? null,
  };
}

// Public endpoint accepts only bounded, validated contact fields; customer data is never returned.
export const saveOrderDraft = createServerFn({ method: "POST" })
  .validator((data) => draftInput.parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const row = orderRow(data, "incomplete");
    const { error: insertError } = await supabaseAdmin
      .from("gift_orders")
      .upsert(row, { onConflict: "order_id", ignoreDuplicates: true });
    if (insertError) throw new Error("Unable to save draft");
    const { error } = await supabaseAdmin
      .from("gift_orders")
      .update({
        name: data.name,
        partner_name: data.partnerName,
        whatsapp: data.whatsapp,
      })
      .eq("order_id", data.orderId)
      .eq("status", "incomplete");
    if (error) throw new Error("Unable to update draft");
    return { ok: true };
  });

export const submitOrder = createServerFn({ method: "POST" })
  .validator((data) => checkoutInput.parse(data))
  .handler(async ({ data }) => {
    let stage = "configuration";
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      stage = "order_lookup";
      const { data: existing, error: lookupError } = await supabaseAdmin
        .from("gift_orders")
        .select("status")
        .eq("order_id", data.orderId)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (existing && existing.status !== "incomplete")
        throw new Error("Order was already submitted");

      const image = Buffer.from(data.receipt.slice(data.receipt.indexOf(",") + 1), "base64");
      if (image.length > 1_300_000 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) {
        throw new Error("Invalid receipt image");
      }
      const receiptPath = `${data.orderId}/${crypto.randomUUID()}.jpg`;
      stage = "receipt_upload";
      const { error: uploadError } = await supabaseAdmin.storage
        .from(receiptBucket)
        .upload(receiptPath, image, { contentType: "image/jpeg", upsert: false });
      if (uploadError) throw uploadError;

      const row = orderRow({ ...data, receiptPath }, "pending");
      stage = "order_write";
      const writeResult = existing
        ? await supabaseAdmin
            .from("gift_orders")
            .update(row)
            .eq("order_id", data.orderId)
            .eq("status", "incomplete")
            .select("order_id")
            .maybeSingle()
        : await supabaseAdmin.from("gift_orders").insert(row).select("order_id").maybeSingle();
      let writeError = writeResult.error;
      let writeData = writeResult.data;
      if (writeError?.code === "23505" && !existing) {
        // The autosaved draft may have been inserted at the same time as checkout.
        // Re-read it, then promote only an incomplete draft to a submitted order.
        const { data: racedDraft, error: retryLookupError } = await supabaseAdmin
          .from("gift_orders")
          .select("status")
          .eq("order_id", data.orderId)
          .maybeSingle();
        if (!retryLookupError && racedDraft?.status === "incomplete") {
          const retryResult = await supabaseAdmin
            .from("gift_orders")
            .update(row)
            .eq("order_id", data.orderId)
            .eq("status", "incomplete")
            .select("order_id")
            .maybeSingle();
          writeError = retryResult.error;
          writeData = retryResult.data;
        }
      }
      if (writeError || !writeData) {
        await supabaseAdmin.storage.from(receiptBucket).remove([receiptPath]);
        throw writeError ?? new Error("Order write returned no row");
      }
      return { orderId: data.orderId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code =
        typeof error === "object" && error && "code" in error ? String(error.code) : undefined;
      console.error("[checkout] Order submission failed", { stage, code, message });
      throw new Error(`CHECKOUT_FAILED:${stage}`);
    }
  });

export const getOwnerOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: user, error: authError } = await context.supabase.auth.getUser(
      context.accessToken,
    );
    if (
      authError ||
      user.user?.email?.toLowerCase() !== OWNER_EMAIL ||
      !user.user.email_confirmed_at
    ) {
      throw new Error("Not authorized");
    }
    const { data, error } = await context.supabase
      .from("gift_orders")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      (data ?? []).map(async (row) => {
        let receipt: string | undefined;
        if (row.receipt_path) {
          const { data: signed, error: signedError } = await supabaseAdmin.storage
            .from(receiptBucket)
            .createSignedUrl(row.receipt_path, 300);
          if (!signedError) receipt = signed.signedUrl;
        } else if (row.receipt?.startsWith("data:image/")) {
          receipt = row.receipt;
        }
        return {
          orderId: row.order_id,
          createdAt: row.created_at,
          name: row.name,
          partnerName: row.partner_name,
          whatsapp: row.whatsapp,
          amount: row.amount,
          status: row.status as "incomplete" | "pending" | "completed" | "delivered",
          ...(receipt ? { receipt } : {}),
        };
      }),
    );
  });

export const setOwnerOrderStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) =>
    z
      .object({ orderId: orderIdSchema, status: z.enum(["pending", "completed", "delivered"]) })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { data: user, error: authError } = await context.supabase.auth.getUser(
      context.accessToken,
    );
    if (
      authError ||
      user.user?.email?.toLowerCase() !== OWNER_EMAIL ||
      !user.user.email_confirmed_at
    ) {
      throw new Error("Not authorized");
    }
    const { error } = await context.supabase
      .from("gift_orders")
      .update({ status: data.status })
      .eq("order_id", data.orderId);
    if (error) throw error;
    return { ok: true };
  });
