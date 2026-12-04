import { supabase } from "./supabase";

export async function adminUsers(action, payload = {}) {
  if (!supabase) throw new Error("Supabase no está configurado.");

  const { data, error } = await supabase.functions.invoke("admin-users", {
    body: { action, ...payload },
  });

  if (error) {
    let message = error.message || "No fue posible comunicarse con el servidor.";
    try {
      const detail = await error.context?.json?.();
      if (detail?.error) message = detail.error;
    } catch {}
    throw new Error(message);
  }

  if (data?.error) throw new Error(data.error);
  return data;
}
