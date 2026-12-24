import { AppDatabase } from '../types/domain';
import { getTodayKey } from '../utils/date';

const DB_STORAGE_KEY = 'basmat_athar_db_v1';

export interface EncryptedBackupEnvelope {
  format: 'basmat-athar-encrypted-v1';
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  salt: string;
  iv: string;
  ciphertext: string;
  exportedAt: string;
}

export interface SafeBackupBundle {
  schemaVersion: number;
  exportedAt: string;
  checksum: string;
  settings?: AppDatabase['settings'];
  teams: AppDatabase['teams'];
  users: Array<Omit<AppDatabase['users'][number], 'passwordHash'>>;
  achievement_types?: AppDatabase['achievementTypes'];
  tasks: AppDatabase['tasks'];
  completions: AppDatabase['completions'];
  achievements: AppDatabase['achievements'];
  notifications: AppDatabase['notifications'];
}

export function readLocalStorageRawDatabase(): AppDatabase | null {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppDatabase;
    if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.tasks)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function computeSha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `len_${text.length}`;
}

export async function buildSafeBackupBundle(db: AppDatabase): Promise<SafeBackupBundle> {
  // Strip any legacy password hashes completely — passwords are never exported or migrated
  const sanitizedUsers = (db.users || []).map(({ passwordHash: _ignored, ...rest }) => rest);

  // Deduplicate task-sourced achievements against completions to avoid double counting
  const completionSignatures = new Set(
    (db.completions || []).map((c) => `${c.userId}|${c.dateKey}|${c.pointsEarned}`)
  );
  const cleanAchievements = (db.achievements || []).filter((a) => {
    if (a.source === 'task') {
      const sig = `${a.userId}|${a.dateKey}|${a.points}`;
      return !completionSignatures.has(sig);
    }
    return true;
  });

  const corePayload = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    ...(db.settings ? { settings: db.settings } : {}),
    teams: db.teams || [],
    users: sanitizedUsers,
    achievement_types: db.achievementTypes || [],
    tasks: db.tasks || [],
    completions: db.completions || [],
    achievements: cleanAchievements,
    notifications: db.notifications || [],
  };

  const checksum = await computeSha256Hex(JSON.stringify(corePayload));
  return { ...corePayload, checksum };
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupBundle(
  bundle: SafeBackupBundle,
  passphrase: string
): Promise<EncryptedBackupEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('يرجى إدخال كلمة مرور للتشفير لا تقل عن 6 أحرف.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(bundle));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    plaintext
  );

  return {
    format: 'basmat-athar-encrypted-v1',
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    salt: bufferToBase64(salt),
    iv: bufferToBase64(iv),
    ciphertext: bufferToBase64(ciphertext),
    exportedAt: new Date().toISOString(),
  };
}

export async function parseAndDecryptBackupFile(
  rawText: string,
  passphrase?: string
): Promise<SafeBackupBundle> {
  const parsed = JSON.parse(rawText) as Record<string, unknown>;

  if (parsed && parsed.format === 'basmat-athar-encrypted-v1') {
    if (!passphrase) {
      throw new Error('ENCRYPTED_BACKUP_NEEDS_PASSPHRASE');
    }
    const env = parsed as unknown as EncryptedBackupEnvelope;
    const salt = base64ToUint8Array(env.salt);
    const iv = base64ToUint8Array(env.iv);
    const ciphertext = base64ToUint8Array(env.ciphertext);
    const key = await deriveAesKey(passphrase, salt);

    try {
      const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
        key,
        ciphertext.buffer as ArrayBuffer
      );
      const innerText = new TextDecoder().decode(decrypted);
      return parseAndDecryptBackupFile(innerText);
    } catch {
      throw new Error('كلمة مرور فك التشفير غير صحيحة أو الملف تالف.');
    }
  }

  // Handle both v1 localStorage exports and v2 sanitized backups
  const usersRaw = Array.isArray(parsed.users) ? (parsed.users as AppDatabase['users']) : [];
  const dbShape: AppDatabase = {
    version: Number(parsed.version || parsed.schemaVersion || 1),
    ...(parsed.settings && typeof parsed.settings === 'object'
      ? { settings: parsed.settings as AppDatabase['settings'] }
      : {}),
    users: usersRaw,
    teams: Array.isArray(parsed.teams) ? (parsed.teams as AppDatabase['teams']) : [],
    achievementTypes: Array.isArray(parsed.achievement_types)
      ? (parsed.achievement_types as AppDatabase['achievementTypes'])
      : [],
    tasks: Array.isArray(parsed.tasks) ? (parsed.tasks as AppDatabase['tasks']) : [],
    completions: Array.isArray(parsed.completions)
      ? (parsed.completions as AppDatabase['completions'])
      : [],
    achievements: Array.isArray(parsed.achievements)
      ? (parsed.achievements as AppDatabase['achievements'])
      : [],
    notifications: Array.isArray(parsed.notifications)
      ? (parsed.notifications as AppDatabase['notifications'])
      : [],
  };

  return buildSafeBackupBundle(dbShape);
}

export function triggerJsonDownload(data: unknown, filenamePrefix = 'basmat-athar-backup'): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}-${getTodayKey()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
