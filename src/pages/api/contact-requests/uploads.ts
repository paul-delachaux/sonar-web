import { randomUUID } from 'node:crypto';
import type { APIRoute } from 'astro';
import { createServiceClient } from '../../../utils/service-client';
import { serverEnv } from '../../../utils/server-env';
import {
  authenticateContactSubmitter,
  consumeContactRateLimit,
  contactRateLimitHash,
  isSiteContactCategory,
  parseContactUploads,
  safeContactFileName,
  SITE_CONTACT_BUCKET,
} from '../../../utils/site-contact';

export const prerender = false;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  const admin = createServiceClient();
  if (!admin) return json({ message: 'Le stockage des demandes n’est pas configuré.' }, 503);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return json({ message: 'La requête de pièces jointes est invalide.' }, 400);
  }

  if (!isSiteContactCategory(payload.category)) {
    return json({ message: 'Choisissez un sujet de demande valide.' }, 400);
  }
  const submitter = await authenticateContactSubmitter(request, payload.category);
  if (!submitter.ok) return json({ message: submitter.message }, submitter.status);

  let files;
  try {
    files = parseContactUploads(payload.files);
  } catch (error) {
    return json({ message: error instanceof Error ? error.message : 'Les pièces jointes sont invalides.' }, 400);
  }
  if (!files.length) return json({ message: 'Aucun fichier à préparer.' }, 400);

  const serviceKey = serverEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return json({ message: 'Le stockage des demandes n’est pas configuré.' }, 503);

  try {
    const permitted = await consumeContactRateLimit(
      admin,
      contactRateLimitHash(request, serviceKey, 'upload'),
      10,
      60 * 60,
    );
    if (!permitted) return json({ message: 'Trop de tentatives de dépôt. Réessayez dans une heure.' }, 429);

    const draftId = randomUUID();
    const day = new Date().toISOString().slice(0, 10);
    const uploads = await Promise.all(files.map(async (file) => {
      const path = `staging/${day}/${draftId}/${randomUUID()}-${safeContactFileName(file.name)}`;
      const { data, error } = await admin.storage
        .from(SITE_CONTACT_BUCKET)
        .createSignedUploadUrl(path, { upsert: false });
      if (error) throw error;
      return { path, token: data.token };
    }));

    return json({ draftId, day, uploads });
  } catch (error) {
    console.error('[contact-requests/uploads] Could not create signed upload URLs:', error);
    return json({ message: 'Impossible de préparer les pièces jointes. Réessayez plus tard.' }, 503);
  }
};
