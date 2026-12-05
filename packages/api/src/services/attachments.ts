import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import type { Knex } from 'knex';
import { config } from '../config.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import type { CurrentUser } from './grievances.js';
import { insertReturningId } from '../db/helpers.js';

/**
 * File uploads: validated by type/size/extension with a magic-byte sniff,
 * stored under STORAGE_DIR/uploads with a random name (no path traversal —
 * downloads are served by row id, never by stored filename).
 */

const ALLOWED_MIME: Record<string, string[]> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'application/pdf': ['.pdf'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
};

const MAX_BYTES = config.maxUploadMb * 1024 * 1024;

function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
  return null;
}

export function validateUpload(filename: string, mimeType: string, size: number, buffer: Buffer): { mime: string } {
  if (size > MAX_BYTES) throw badRequest(`File exceeds the ${config.maxUploadMb} MB limit`);
  if (size === 0) throw badRequest('File is empty');

  const ext = path.extname(filename).toLowerCase();
  let mime = mimeType;

  // Trust magic bytes over the client-supplied content type where we can sniff.
  const sniffed = sniffMime(buffer);
  if (sniffed) mime = sniffed;

  const allowed = ALLOWED_MIME[mime];
  if (!allowed) {
    throw badRequest(`Unsupported file type: ${mimeType || 'unknown'}`);
  }
  if (!allowed.includes(ext)) {
    throw badRequest(`File extension .${ext.replace('.', '')} does not match type ${mime}`);
  }
  return { mime };
}

export interface StoredUpload {
  id: number;
  filename: string;
  mimeType: string;
  size: number;
  visibility: 'public' | 'internal';
  path: string;
}

export async function saveAttachment(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  filename: string,
  mimeType: string,
  size: number,
  buffer: Buffer,
  visibility: 'public' | 'internal',
  at: Date,
): Promise<StoredUpload> {
  // Authorization: officers/admins may attach (internal or public); contractors
  // may attach public evidence to their own grievances.
  const grievance = await db('grievances').where({ id: grievanceId }).first();
  if (!grievance) throw notFound('Grievance not found');
  if (user.role === 'contractor') {
    if (grievance.company_id !== user.company_id) throw notFound('Grievance not found');
    if (visibility !== 'public') throw forbidden('Contractors can only add public attachments');
  } else if (user.role !== 'admin' && grievance.officer_id !== user.id) {
    throw forbidden('Only the assigned officer can attach files to this grievance');
  }

  const { mime } = validateUpload(filename, mimeType, size, buffer);

  const uploadsDir = path.join(config.storageDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const storedName = `${randomBytes(12).toString('hex')}${path.extname(filename)}`;
  // Store an absolute path so res.sendFile works regardless of cwd.
  const storedPath = path.resolve(uploadsDir, storedName);
  fs.writeFileSync(storedPath, buffer);

  const id = await insertReturningId(db, 'attachments', {
    grievance_id: grievanceId,
    uploader_id: user.id,
    filename,
    stored_path: storedPath,
    mime_type: mime,
    size_bytes: size,
    visibility,
    created_at: at.toISOString(),
  });

  return { id, filename, mimeType: mime, size, visibility, path: storedPath };
}

/**
 * Serve an attachment by id with authorization and isolation: contractors can
 * only fetch public attachments of their own company's grievances; internal
 * attachments are refused (403 for officers outside the assignment, 404 for
 * contractors so existence is never leaked).
 */
export async function getAttachmentForUser(
  db: Knex,
  user: CurrentUser,
  attachmentId: number,
): Promise<{ path: string; filename: string; mimeType: string }> {
  const row = await db('attachments').where({ id: attachmentId }).first();
  if (!row) throw notFound('Attachment not found');

  const grievance = await db('grievances').where({ id: row.grievance_id as number }).first();
  if (!grievance) throw notFound('Attachment not found');

  if (row.visibility === 'internal') {
    if (user.role === 'contractor') throw notFound('Attachment not found');
    if (user.role !== 'admin' && grievance.officer_id !== user.id) {
      throw forbidden('You cannot access this internal attachment');
    }
  } else {
    // public
    if (user.role === 'contractor' && grievance.company_id !== user.company_id) {
      throw notFound('Attachment not found');
    }
  }

  if (!fs.existsSync(row.stored_path as string)) throw notFound('Attachment file is missing');
  return { path: row.stored_path as string, filename: row.filename as string, mimeType: row.mime_type as string };
}
