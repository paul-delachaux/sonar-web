import { randomUUID } from 'node:crypto';
import type { APIRoute } from 'astro';
import { isValidEmail } from '../../utils/auth-validation';
import { createServiceClient } from '../../utils/service-client';
import { serverEnv } from '../../utils/server-env';
import {
  authenticateContactSubmitter,
  consumeContactRateLimit,
  contactRateLimitHash,
  isSafeContactUrl,
  isSiteContactCategory,
  parseContactUploads,
  safeContactFileName,
  SITE_CONTACT_BUCKET,
  type SiteContactAttachment,
} from '../../utils/site-contact';

export const prerender = false;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  const admin = createServiceClient();
  if (!admin) return json({ message: 'Le formulaire de contact n’est pas configuré.' }, 503);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return json({ message: 'Le formulaire envoyé est invalide.' }, 400);
  }

  if (String(payload.website || '').trim()) {
    return json({ message: 'Le formulaire n’a pas pu être envoyé.' }, 400);
  }
  if (!isSiteContactCategory(payload.category)) {
    return json({ message: 'Choisissez un sujet de demande valide.' }, 400);
  }

  const submitter = await authenticateContactSubmitter(request, payload.category);
  if (!submitter.ok) return json({ message: submitter.message }, submitter.status);

  const subject = String(payload.subject || '').trim();
  const body = String(payload.body || '').trim();
  const contactName = String(payload.contact_name || '').trim();
  const contactEmail = String(payload.contact_email || '').trim();
  const contactPhone = String(payload.contact_phone || '').trim();
  const articleReference = String(payload.article_reference || '').trim();
  const portfolioUrl = String(payload.portfolio_url || '').trim();

  if (!subject || subject.length > 180) return json({ message: 'Le sujet doit contenir de 1 à 180 caractères.' }, 400);
  if (!body || body.length > 8000) return json({ message: 'Le message doit contenir de 1 à 8 000 caractères.' }, 400);
  if (!contactName || contactName.length > 120) return json({ message: 'Indiquez un nom de 1 à 120 caractères.' }, 400);
  if (!isValidEmail(contactEmail)) return json({ message: 'Indiquez une adresse e-mail valide.' }, 400);
  if (contactPhone.length > 40) return json({ message: 'Le numéro de téléphone est trop long.' }, 400);
  if (payload.category === 'article' && (!articleReference || articleReference.length > 500)) {
    return json({ message: 'Indiquez le titre ou le lien de l’article concerné.' }, 400);
  }
  if (articleReference.length > 500) return json({ message: 'La référence d’article est trop longue.' }, 400);
  if (portfolioUrl.length > 2000 || !isSafeContactUrl(portfolioUrl)) {
    return json({ message: 'Le lien doit être une adresse HTTP ou HTTPS valide.' }, 400);
  }
  if (payload.consent !== true) return json({ message: 'Confirmez la notice de confidentialité avant l’envoi.' }, 400);

  let files;
  try {
    files = parseContactUploads(payload.files);
  } catch (error) {
    return json({ message: error instanceof Error ? error.message : 'Les pièces jointes sont invalides.' }, 400);
  }

  const rawUploads = Array.isArray(payload.files) ? payload.files : [];
  const uploadDay = String(payload.upload_day || '');
  const draftId = String(payload.draft_id || '');
  if (files.length && (
    !/^\d{4}-\d{2}-\d{2}$/.test(uploadDay)
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draftId)
  )) {
    return json({ message: 'La préparation des pièces jointes a expiré. Réessayez l’envoi.' }, 400);
  }

  const serviceKey = serverEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return json({ message: 'Le formulaire de contact n’est pas configuré.' }, 503);

  let movedPaths: string[] = [];
  try {
    const permitted = await consumeContactRateLimit(
      admin,
      contactRateLimitHash(request, serviceKey, 'submit'),
      5,
      60 * 60,
    );
    if (!permitted) return json({ message: 'Trop de demandes envoyées. Réessayez dans une heure.' }, 429);

    const sourceFolder = `staging/${uploadDay}/${draftId}`;
    const listed = files.length
      ? await admin.storage.from(SITE_CONTACT_BUCKET).list(sourceFolder, { limit: 10 })
      : { data: [], error: null };
    if (listed.error) throw listed.error;

    const attachmentsToMove = files.map((file, index) => {
      const raw = rawUploads[index] as Record<string, unknown>;
      const path = String(raw.path || '');
      const prefix = `${sourceFolder}/`;
      if (!path.startsWith(prefix) || path.includes('..')) {
        throw new Error('Une pièce jointe a expiré. Sélectionnez-la de nouveau.');
      }

      const storedName = path.slice(prefix.length);
      if (storedName.includes('/')) throw new Error('Le chemin d’une pièce jointe est invalide.');
      const entry = (listed.data || []).find((item) => item.name === storedName);
      if (!entry) throw new Error('Une pièce jointe est introuvable. Sélectionnez-la de nouveau.');
      const metadata = (entry.metadata || {}) as { size?: number; contentLength?: number; mimetype?: string };
      const actualSize = Number(metadata.size || metadata.contentLength || 0);
      if (actualSize !== file.size || (metadata.mimetype && metadata.mimetype !== file.type)) {
        throw new Error('Le contenu d’une pièce jointe ne correspond pas au fichier sélectionné.');
      }

      return { ...file, sourcePath: path };
    });

    const requestId = randomUUID();
    const attachments: SiteContactAttachment[] = [];
    for (const file of attachmentsToMove) {
      const path = `requests/${requestId}/${randomUUID()}-${safeContactFileName(file.name)}`;
      const { error } = await admin.storage.from(SITE_CONTACT_BUCKET).move(file.sourcePath, path);
      if (error) throw error;
      movedPaths.push(path);
      attachments.push({ path, name: file.name, type: file.type, size: file.size });
    }

    const { error } = await admin.from('site_contact_requests').insert({
      id: requestId,
      category: payload.category,
      subject,
      body,
      article_reference: articleReference || null,
      portfolio_url: portfolioUrl || null,
      contact_name: contactName,
      contact_email: contactEmail,
      contact_phone: contactPhone || null,
      account_id: submitter.accountId,
      attachments,
    });
    if (error) throw error;

    return json({ ok: true, id: requestId }, 201);
  } catch (error) {
    if (movedPaths.length) {
      const { error: cleanupError } = await admin.storage.from(SITE_CONTACT_BUCKET).remove(movedPaths);
      if (cleanupError) console.error('[contact-requests] Could not clean up failed request attachments:', cleanupError);
    }
    console.error('[contact-requests] Could not create request:', error);
    return json({ message: error instanceof Error ? error.message : 'Impossible d’enregistrer la demande.' }, 500);
  }
};
