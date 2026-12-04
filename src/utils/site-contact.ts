import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase, createSupabaseWithAuth } from './supabase';

export const SITE_CONTACT_BUCKET = 'site-contact-requests';

export const SITE_CONTACT_CATEGORIES = ['site', 'article', 'technical', 'application'] as const;
export type SiteContactCategory = (typeof SITE_CONTACT_CATEGORIES)[number];

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const IMAGE_EXTENSIONS: Record<string, string[]> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
};
const DOCUMENT_TYPES: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.oasis.opendocument.text': '.odt',
};
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export type SiteContactUpload = {
  name: string;
  type: string;
  size: number;
};

export type SiteContactAttachment = SiteContactUpload & {
  path: string;
};

export function isSiteContactCategory(value: unknown): value is SiteContactCategory {
  return typeof value === 'string' && SITE_CONTACT_CATEGORIES.includes(value as SiteContactCategory);
}

export function safeContactFileName(value: unknown): string {
  const name = String(value || 'piece-jointe')
    .replace(/[\\/\0]/g, '-')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 100);
  return name || 'piece-jointe';
}

export function parseContactUploads(value: unknown): SiteContactUpload[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 4) {
    throw new Error('Ajoutez au maximum 3 images et 1 document.');
  }

  let imageCount = 0;
  let documentCount = 0;
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new Error('Une pièce jointe est invalide.');
    const file = raw as Record<string, unknown>;
    const name = safeContactFileName(file.name);
    const type = typeof file.type === 'string' ? file.type : '';
    const size = Number(file.size);

    if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Une pièce jointe est vide ou invalide.');
    if (IMAGE_TYPES.has(type)) {
      imageCount += 1;
      if (imageCount > 3) throw new Error('Ajoutez au maximum 3 images.');
      if (size > MAX_IMAGE_BYTES) throw new Error('Chaque image doit faire 4 Mo maximum.');
      if (!IMAGE_EXTENSIONS[type].some((extension) => name.toLowerCase().endsWith(extension))) {
        throw new Error('L’extension d’une image ne correspond pas à son format.');
      }
      return { name, type, size };
    }

    const requiredExtension = DOCUMENT_TYPES[type];
    if (!requiredExtension) throw new Error('Documents acceptés : PDF, DOCX et ODT.');
    documentCount += 1;
    if (documentCount > 1) throw new Error('Ajoutez au maximum 1 document.');
    if (size > MAX_DOCUMENT_BYTES) throw new Error('Le document doit faire 10 Mo maximum.');
    if (!name.toLowerCase().endsWith(requiredExtension)) {
      throw new Error(`Le nom du document doit se terminer par ${requiredExtension}.`);
    }
    return { name, type, size };
  });
}

export async function authenticateContactSubmitter(
  request: Request,
  category: SiteContactCategory,
): Promise<
  | { ok: true; accountId: string | null }
  | { ok: false; status: number; message: string }
> {
  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  if (!token) {
    return category === 'technical'
      ? { ok: true, accountId: null }
      : { ok: false, status: 401, message: 'Connectez-vous pour envoyer ce type de demande.' };
  }

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    return { ok: false, status: 401, message: 'Votre session a expiré. Reconnectez-vous puis réessayez.' };
  }

  const userClient = createSupabaseWithAuth(token);
  const { data: account, error: accountError } = await userClient
    .from('accounts')
    .select('id')
    .eq('id', data.user.id)
    .maybeSingle();

  if (accountError || !account) {
    return { ok: false, status: 403, message: 'Votre profil de compte est introuvable.' };
  }
  return { ok: true, accountId: account.id as string };
}

export function contactRateLimitHash(request: Request, secret: string, scope: string): string {
  const explicitIp = request.headers.get('x-real-ip')?.trim();
  const forwardedIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const subject = explicitIp || forwardedIp || 'unknown';
  return createHmac('sha256', secret).update(`${scope}\0${subject}`).digest('hex');
}

export async function consumeContactRateLimit(
  client: SupabaseClient,
  subjectHash: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const { data, error } = await client.rpc('consume_site_contact_rate_limit', {
    p_subject_hash: subjectHash,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  return data === true;
}

export function isSafeContactUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
