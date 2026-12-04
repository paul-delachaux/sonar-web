import { timingSafeEqual } from 'node:crypto';
import type { APIRoute } from 'astro';
import { createServiceClient } from '../../../utils/service-client';
import { serverEnv } from '../../../utils/server-env';
import { SITE_CONTACT_BUCKET, type SiteContactAttachment } from '../../../utils/site-contact';

export const prerender = false;

const TABLE = 'site_contact_requests';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
  });
}

function validCronAuthorization(request: Request, secret: string) {
  const actual = Buffer.from(request.headers.get('Authorization') || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function removeStaleStagingUploads(
  admin: NonNullable<ReturnType<typeof createServiceClient>>,
  olderThanDay: string,
) {
  const bucket = admin.storage.from(SITE_CONTACT_BUCKET);
  const { data: days, error: daysError } = await bucket.list('staging', { limit: 1000 });
  if (daysError) throw daysError;

  let removed = 0;
  for (const dayEntry of days || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayEntry.name) || dayEntry.name >= olderThanDay) continue;
    const dayPath = `staging/${dayEntry.name}`;
    const { data: drafts, error: draftsError } = await bucket.list(dayPath, { limit: 1000 });
    if (draftsError) throw draftsError;

    for (const draft of drafts || []) {
      const draftPath = `${dayPath}/${draft.name}`;
      const { data: files, error: filesError } = await bucket.list(draftPath, { limit: 1000 });
      if (filesError) throw filesError;
      const paths = (files || [])
        .filter((file) => file.id)
        .map((file) => `${draftPath}/${file.name}`);
      for (let offset = 0; offset < paths.length; offset += 100) {
        const batch = paths.slice(offset, offset + 100);
        const { error } = await bucket.remove(batch);
        if (error) throw error;
        removed += batch.length;
      }
    }
  }
  return removed;
}

export const GET: APIRoute = async ({ request }) => {
  const secret = serverEnv('CRON_SECRET');
  if (!secret) return json({ message: 'CRON_SECRET n’est pas configuré.' }, 503);
  if (!validCronAuthorization(request, secret)) return json({ message: 'Accès interdit.' }, 401);

  const admin = createServiceClient();
  if (!admin) return json({ message: 'Supabase service role n’est pas configuré.' }, 503);

  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const bucket = admin.storage.from(SITE_CONTACT_BUCKET);
  let deleted = 0;
  while (true) {
    const { data: expired, error: readError } = await admin
      .from(TABLE)
      .select('id, attachments')
      .in('status', ['accepted', 'declined'])
      .lt('responded_at', cutoff)
      .limit(500);
    if (readError) {
      console.error('[cron/contact-request-cleanup] Could not load expired requests:', readError);
      return json({ message: 'Impossible de charger les demandes à purger.' }, 500);
    }

    const expiredItems = expired || [];
    if (!expiredItems.length) break;

    const attachmentPaths = expiredItems.flatMap((item) =>
      (Array.isArray(item.attachments) ? item.attachments as SiteContactAttachment[] : [])
        .map((attachment) => attachment.path)
        .filter((path): path is string => typeof path === 'string' && path.startsWith('requests/')),
    );
    for (let offset = 0; offset < attachmentPaths.length; offset += 100) {
      const { error } = await bucket.remove(attachmentPaths.slice(offset, offset + 100));
      if (error) {
        console.error('[cron/contact-request-cleanup] Could not remove expired attachments:', error);
        return json({ message: 'Les pièces jointes expirées n’ont pas pu être supprimées.' }, 500);
      }
    }

    const ids = expiredItems.map((item) => item.id);
    const { data, error } = await admin
      .from(TABLE)
      .delete()
      .in('id', ids)
      .in('status', ['accepted', 'declined'])
      .lt('responded_at', cutoff)
      .select('id');
    if (error) {
      console.error('[cron/contact-request-cleanup] Could not delete expired requests:', error);
      return json({ message: 'Les demandes expirées n’ont pas pu être supprimées.' }, 500);
    }
    const batchDeleted = data?.length || 0;
    deleted += batchDeleted;
    if (!batchDeleted) {
      return json({ message: 'Certaines demandes expirées n’ont pas pu être supprimées.' }, 500);
    }
  }

  const olderThanDay = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let stagingUploadsRemoved: number;
  try {
    stagingUploadsRemoved = await removeStaleStagingUploads(admin, olderThanDay);
  } catch (error) {
    console.error('[cron/contact-request-cleanup] Could not remove abandoned uploads:', error);
    return json({ message: 'Les pièces jointes abandonnées n’ont pas pu être supprimées.' }, 500);
  }

  const { error: rateLimitError } = await admin
    .from('site_contact_rate_limits')
    .delete()
    .lt('window_started_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
  if (rateLimitError) {
    console.error('[cron/contact-request-cleanup] Could not remove old rate-limit records:', rateLimitError);
    return json({ message: 'Les anciennes données de limitation n’ont pas pu être supprimées.' }, 500);
  }

  return json({ ok: true, requestsDeleted: deleted, stagingFilesRemoved: stagingUploadsRemoved });
};
