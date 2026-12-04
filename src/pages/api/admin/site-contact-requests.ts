import type { APIRoute } from 'astro';
import { requireCmsAdmin } from '../../../utils/admin-github';
import { createServiceClient } from '../../../utils/service-client';
import { SITE_CONTACT_BUCKET, type SiteContactAttachment } from '../../../utils/site-contact';

export const prerender = false;

const TABLE = 'site_contact_requests';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
  });
}

function setupMessage(error: { code?: string; message?: string }) {
  if (error.code === '42P01' || error.code === 'PGRST205' || /relation .* does not exist/i.test(error.message || '')) {
    return 'La boîte de demandes n’est pas configurée dans Supabase. Exécutez supabase/site-contact-requests.sql.';
  }
  if (error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist/i.test(error.message || '')) {
    return 'Le schéma des demandes doit être mis à jour dans Supabase. Réexécutez supabase/site-contact-requests.sql.';
  }
  if (error.code === '404' || /bucket .* not found|bucket not found/i.test(error.message || '')) {
    return 'Le stockage des demandes n’est pas configuré. Exécutez supabase/site-contact-requests.sql.';
  }
  return error.message || 'Une erreur Supabase est survenue.';
}

async function signedAttachments(
  admin: NonNullable<ReturnType<typeof createServiceClient>>,
  attachments: SiteContactAttachment[],
) {
  return Promise.all(attachments.map(async (attachment) => {
    const { data, error } = await admin.storage.from(SITE_CONTACT_BUCKET).createSignedUrl(attachment.path, 3600);
    if (error) throw error;
    return { ...attachment, url: data.signedUrl };
  }));
}

export const GET: APIRoute = async ({ request }) => {
  const auth = await requireCmsAdmin(request);
  if (!auth.ok) return json({ message: auth.message }, auth.status);

  const admin = createServiceClient();
  if (!admin) return json({ message: 'La boîte de demandes n’est pas configurée.' }, 503);

  const { data, error } = await admin
    .from(TABLE)
    .select('id, category, subject, body, article_reference, portfolio_url, contact_name, contact_email, contact_phone, attachments, status, admin_note, response_by, responded_at, created_at')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) {
    console.error('[admin/site-contact-requests] Could not load requests:', error);
    return json({ message: setupMessage(error) }, 503);
  }

  try {
    const requests = await Promise.all((data || []).map(async (item) => ({
      ...item,
      attachments: await signedAttachments(
        admin,
        (Array.isArray(item.attachments) ? item.attachments : []) as SiteContactAttachment[],
      ),
    })));
    return json({ requests });
  } catch (error) {
    console.error('[admin/site-contact-requests] Could not sign attachments:', error);
    return json({ message: 'Impossible de charger les pièces jointes privées.' }, 500);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const auth = await requireCmsAdmin(request);
  if (!auth.ok) return json({ message: auth.message }, auth.status);

  const admin = createServiceClient();
  if (!admin) return json({ message: 'La boîte de demandes n’est pas configurée.' }, 503);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return json({ message: 'La réponse envoyée est invalide.' }, 400);
  }

  const id = typeof payload.id === 'string' ? payload.id : '';
  const action = payload.action;
  const decision = payload.decision;
  const note = typeof payload.note === 'string' ? payload.note.trim() : '';
  if (!UUID_PATTERN.test(id)) return json({ message: 'La demande sélectionnée est invalide.' }, 400);
  if (note.length > 5000) return json({ message: 'La note interne ne peut pas dépasser 5 000 caractères.' }, 400);

  const now = new Date().toISOString();
  let update = admin.from(TABLE).update({ updated_at: now }).eq('id', id);

  if (action === 'save_note') {
    update = admin.from(TABLE)
      .update({ admin_note: note || null, updated_at: now })
      .eq('id', id);
  } else if (action === 'reopen') {
    update = admin.from(TABLE)
      .update({ status: 'pending', response_by: null, responded_at: null, updated_at: now })
      .eq('id', id)
      .in('status', ['accepted', 'declined']);
  } else if (action === 'decide' && (decision === 'accepted' || decision === 'declined')) {
    update = admin.from(TABLE)
      .update({
        status: decision,
        admin_note: note || null,
        response_by: auth.login,
        responded_at: now,
        updated_at: now,
      })
      .eq('id', id)
      .eq('status', 'pending');
  } else {
    return json({ message: 'Choisissez une action valide.' }, 400);
  }

  const { data: updated, error } = await update
    .select('id, status, admin_note, response_by, responded_at')
    .maybeSingle();
  if (error) {
    console.error('[admin/site-contact-requests] Could not save request decision:', error);
    return json({ message: setupMessage(error) }, 500);
  }
  if (!updated) return json({ message: 'Cette demande n’existe plus ou a déjà été traitée.' }, 409);
  return json({ ok: true, request: updated });
};

export const DELETE: APIRoute = async ({ request }) => {
  const auth = await requireCmsAdmin(request);
  if (!auth.ok) return json({ message: auth.message }, auth.status);

  const admin = createServiceClient();
  if (!admin) return json({ message: 'La boîte de demandes n’est pas configurée.' }, 503);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return json({ message: 'La sélection à supprimer est invalide.' }, 400);
  }

  const ids = Array.isArray(payload.ids)
    ? [...new Set(payload.ids.filter((id): id is string => typeof id === 'string'))]
    : typeof payload.id === 'string' ? [payload.id] : [];
  if (!ids.length || ids.length > 100 || ids.some((id) => !UUID_PATTERN.test(id))) {
    return json({ message: 'Sélectionnez de 1 à 100 demandes valides.' }, 400);
  }

  const { data: items, error: readError } = await admin
    .from(TABLE)
    .select('id, attachments')
    .in('id', ids);
  if (readError) {
    console.error('[admin/site-contact-requests] Could not load requests for deletion:', readError);
    return json({ message: setupMessage(readError) }, 500);
  }
  if (!items?.length) return json({ message: 'Aucune demande sélectionnée n’existe encore.' }, 404);

  const paths = items.flatMap((item) =>
    (Array.isArray(item.attachments) ? item.attachments as SiteContactAttachment[] : [])
      .map((attachment) => attachment.path)
      .filter((path): path is string => typeof path === 'string' && path.startsWith('requests/')),
  );
  if (paths.length) {
    const { error: storageError } = await admin.storage.from(SITE_CONTACT_BUCKET).remove(paths);
    if (storageError) {
      console.error('[admin/site-contact-requests] Could not remove request attachments:', storageError);
      return json({ message: 'Les pièces jointes n’ont pas pu être supprimées ; les demandes sont conservées.' }, 500);
    }
  }

  const { data: deleted, error } = await admin
    .from(TABLE)
    .delete()
    .in('id', items.map((item) => item.id))
    .select('id');
  if (error) {
    console.error('[admin/site-contact-requests] Could not delete requests:', error);
    return json({ message: setupMessage(error) }, 500);
  }
  return json({ ok: true, deleted: deleted?.length || 0 });
};
