import { Injectable } from '@angular/core';

export interface TimestampedSubscription {
  subscribed: boolean;
  updatedAt: number;
}

export interface TimestampedStop {
  stopId: string;
  updatedAt: number;
}

export interface DriveBackup {
  version: 1;
  subscriptions: Record<string, TimestampedSubscription>;
  lastStops: Record<string, TimestampedStop>;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(options: { prompt: string }): void;
}

interface GoogleOAuth2 {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (response: GoogleTokenResponse) => void;
    error_callback: (error: { type: string; message?: string }) => void;
  }): GoogleTokenClient;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleOAuth2;
      };
    };
  }
}

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const BACKUP_NAME = 'busbuddy-subscriptions.json';

const EMPTY_BACKUP: DriveBackup = {
  version: 1,
  subscriptions: {},
  lastStops: {},
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseBackup(value: unknown): DriveBackup {
  if (
    !isRecord(value) ||
    value['version'] !== 1 ||
    !isRecord(value['subscriptions']) ||
    !isRecord(value['lastStops'])
  ) {
    throw new TypeError('Google Drive backup has an unsupported format.');
  }

  const subscriptions: DriveBackup['subscriptions'] = {};
  for (const [routeId, entry] of Object.entries(value['subscriptions'])) {
    if (
      routeId.length === 0 ||
      !isRecord(entry) ||
      typeof entry['subscribed'] !== 'boolean' ||
      typeof entry['updatedAt'] !== 'number' ||
      !Number.isFinite(entry['updatedAt'])
    ) {
      throw new TypeError('Google Drive backup contains an invalid subscription.');
    }
    subscriptions[routeId] = {
      subscribed: entry['subscribed'],
      updatedAt: entry['updatedAt'],
    };
  }

  const lastStops: DriveBackup['lastStops'] = {};
  for (const [routeId, entry] of Object.entries(value['lastStops'])) {
    if (
      routeId.length === 0 ||
      !isRecord(entry) ||
      typeof entry['stopId'] !== 'string' ||
      typeof entry['updatedAt'] !== 'number' ||
      !Number.isFinite(entry['updatedAt'])
    ) {
      throw new TypeError('Google Drive backup contains an invalid stop preference.');
    }
    lastStops[routeId] = {
      stopId: entry['stopId'],
      updatedAt: entry['updatedAt'],
    };
  }

  return { version: 1, subscriptions, lastStops };
}

function mergeVersionedRecords<T extends { updatedAt: number }>(
  local: Record<string, T>,
  remote: Record<string, T>,
): Record<string, T> {
  const merged = { ...remote };
  for (const [key, localValue] of Object.entries(local)) {
    const remoteValue = remote[key];
    if (!remoteValue || localValue.updatedAt >= remoteValue.updatedAt) {
      merged[key] = localValue;
    }
  }
  return merged;
}

export function mergeDriveBackups(local: DriveBackup, remote: DriveBackup): DriveBackup {
  return {
    version: 1,
    subscriptions: mergeVersionedRecords(local.subscriptions, remote.subscriptions),
    lastStops: mergeVersionedRecords(local.lastStops, remote.lastStops),
  };
}

@Injectable({ providedIn: 'root' })
export class GoogleDriveService {
  private clientId = '';
  private scriptPromise?: Promise<void>;
  private accessToken = '';
  private tokenExpiresAt = 0;
  private fileId = '';
  private operationQueue: Promise<void> = Promise.resolve();

  async initialize(): Promise<boolean> {
    const configUrl = new URL('google-drive-config.json', document.baseURI);
    const response = await fetch(configUrl);
    if (!response.ok) {
      throw new Error(`Unable to load Google Drive configuration (${response.status}).`);
    }

    const config: unknown = await response.json();
    if (!isRecord(config) || typeof config['clientId'] !== 'string') {
      throw new TypeError('Google Drive configuration must include a clientId.');
    }
    this.clientId = config['clientId'].trim();
    if (!this.clientId) return false;

    await this.loadIdentityLibrary();
    return true;
  }

  async connectAndSync(local: DriveBackup): Promise<DriveBackup> {
    const token =
      this.accessToken && Date.now() < this.tokenExpiresAt
        ? this.accessToken
        : await this.requestAccessToken();
    return this.enqueue(() => this.syncWithToken(local, token));
  }

  async syncWithCurrentToken(local: DriveBackup): Promise<DriveBackup> {
    if (!this.accessToken || Date.now() >= this.tokenExpiresAt) {
      this.clearSession();
      throw new Error('Google Drive 授權已到期，請重新連接以同步。');
    }
    const token = this.accessToken;
    return this.enqueue(() => this.syncWithToken(local, token));
  }

  disconnect(): void {
    this.clearSession();
  }

  private async enqueue(operation: () => Promise<DriveBackup>): Promise<DriveBackup> {
    const next = this.operationQueue.then(operation, operation);
    this.operationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private clearSession(): void {
    this.accessToken = '';
    this.tokenExpiresAt = 0;
    this.fileId = '';
  }

  private async loadIdentityLibrary(): Promise<void> {
    if (window.google?.accounts?.oauth2) return;
    if (!this.scriptPromise) {
      this.scriptPromise = new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = () => {
          if (window.google?.accounts?.oauth2) resolve();
          else reject(new Error('Google Identity Services did not initialize.'));
        };
        script.onerror = () => reject(new Error('Unable to load Google Identity Services.'));
        document.head.append(script);
      });
    }
    await this.scriptPromise;
  }

  private requestAccessToken(): Promise<string> {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2 || !this.clientId) {
      throw new Error('Google Drive is not configured.');
    }

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, token?: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        if (error) reject(error);
        else if (token) resolve(token);
        else reject(new Error('Google did not return an access token.'));
      };
      const timeout = window.setTimeout(
        () => finish(new Error('Google authorization timed out. Please try again.')),
        120_000,
      );

      try {
        const client = oauth2.initTokenClient({
          client_id: this.clientId,
          scope: DRIVE_SCOPE,
          include_granted_scopes: true,
          callback: (response) => {
            if (response.error) {
              finish(new Error(response.error_description ?? response.error));
              return;
            }
            if (!response.access_token) {
              finish(new Error('Google did not return an access token.'));
              return;
            }
            this.accessToken = response.access_token;
            this.tokenExpiresAt =
              Date.now() + Math.max(0, (response.expires_in ?? 3600) - 60) * 1000;
            finish(undefined, response.access_token);
          },
          error_callback: (error) =>
            finish(new Error(error.message ?? `Google authorization ${error.type}.`)),
        });
        client.requestAccessToken({ prompt: 'select_account' });
      } catch (error) {
        finish(error instanceof Error ? error : new Error('Unable to start Google authorization.'));
      }
    });
  }

  private async syncWithToken(local: DriveBackup, token: string): Promise<DriveBackup> {
    const remote = await this.readBackup(token);
    const merged = mergeDriveBackups(local, remote ?? EMPTY_BACKUP);
    await this.writeBackup(token, merged);
    return merged;
  }

  private async readBackup(token: string): Promise<DriveBackup | null> {
    if (this.fileId) {
      const response = await fetch(
        `${DRIVE_API}/files/${encodeURIComponent(this.fileId)}?alt=media`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (response.ok) return this.parseBackupResponse(response);
      if (response.status !== 404) {
        this.ensureOk(response, 'Unable to read Google Drive backup');
      }
      this.fileId = '';
    }

    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: `name = '${BACKUP_NAME}' and trashed = false`,
      fields: 'files(id)',
      pageSize: '10',
    });
    const listResponse = await fetch(`${DRIVE_API}/files?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    this.ensureOk(listResponse, 'Unable to find Google Drive backup');

    const result: unknown = await listResponse.json();
    if (!isRecord(result)) {
      throw new TypeError('Google Drive returned an invalid file list.');
    }
    const files = Array.isArray(result['files']) ? result['files'] : [];
    const file = files.find(
      (item): item is Record<string, unknown> => isRecord(item) && typeof item['id'] === 'string',
    );
    if (!file || typeof file['id'] !== 'string') return null;
    this.fileId = file['id'];

    const response = await fetch(
      `${DRIVE_API}/files/${encodeURIComponent(this.fileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    this.ensureOk(response, 'Unable to read Google Drive backup');
    return this.parseBackupResponse(response);
  }

  private async parseBackupResponse(response: Response): Promise<DriveBackup> {
    const content = await response.text();
    if (!content.trim()) return EMPTY_BACKUP;
    const parsed: unknown = JSON.parse(content);
    return parseBackup(parsed);
  }

  private async writeBackup(token: string, backup: DriveBackup): Promise<void> {
    if (!this.fileId) {
      const createResponse = await fetch(`${DRIVE_API}/files?fields=id`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: BACKUP_NAME,
          mimeType: 'application/json',
          parents: ['appDataFolder'],
        }),
      });
      this.ensureOk(createResponse, 'Unable to create Google Drive backup');
      const created: unknown = await createResponse.json();
      if (!isRecord(created) || typeof created['id'] !== 'string') {
        throw new TypeError('Google Drive did not return the backup file ID.');
      }
      this.fileId = created['id'];
    }

    const response = await fetch(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(this.fileId)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(backup),
      },
    );
    this.ensureOk(response, 'Unable to update Google Drive backup');
  }

  private ensureOk(response: Response, action: string): void {
    if (response.ok) return;
    if (response.status === 401) this.clearSession();
    throw new Error(`${action} (${response.status}).`);
  }
}
