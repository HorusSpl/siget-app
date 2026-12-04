import { supabase } from "./supabase";

export async function createRequest(payload) {
  if (!supabase) throw new Error("Falta configurar Supabase. Revisa el archivo .env.");
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error("Debes iniciar sesión.");
  const { data, error } = await supabase.from("requests").insert({
    ...payload,
    requester_id: auth.user.id,
    status: "pendiente_aprobacion"
  }).select().single();
  if (error) throw error;
  return data;
}

export async function getMyRequests() {
  if (!supabase) return [];
  const { data, error } = await supabase.from("requests").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function decideRequest(requestId, decision, comment = "") {
  if (!supabase) throw new Error("Supabase no está configurado.");
  const { data, error } = await supabase.rpc("decide_request", {
    p_request_id: requestId,
    p_decision: decision,
    p_comment: comment
  });
  if (error) throw error;
  return data;
}

export async function markAttended(requestId, note = "") {
  if (!supabase) throw new Error("Supabase no está configurado.");
  const { data, error } = await supabase.rpc("mark_request_attended", {
    p_request_id: requestId,
    p_note: note
  });
  if (error) throw error;
  return data;
}
