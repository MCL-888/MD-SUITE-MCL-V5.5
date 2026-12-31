import {Capacitor, registerPlugin} from '@capacitor/core';

export const APP_UPDATE_REPO = 'MCL-888/MD-SUITE-MCL-V5.5';
export const APP_UPDATE_RELEASES_API = `https://api.github.com/repos/${APP_UPDATE_REPO}/releases/latest`;
export const APP_UPDATE_ALLOWED_PREFIX = `https://github.com/${APP_UPDATE_REPO}/releases/download/`;

interface AppUpdaterNativePlugin {
  getAppVersion(): Promise<{versionName: string; versionCode: number; packageName?: string}>;
  downloadAndInstall(options: {
    url: string;
    sha256: string;
    fileName: string;
  }): Promise<{started?: boolean; needsPermission?: boolean; message?: string}>;
}

const AppUpdaterNative = registerPlugin<AppUpdaterNativePlugin>('AppUpdater');

export interface InstalledAppVersion {
  versionName: string;
  versionCode: number;
  isNativeAndroid: boolean;
}

export interface RemoteAppRelease {
  tagName: string;
  versionName: string;
  versionCode: number;
  apkName: string;
  apkUrl: string;
  sha256: string;
  sizeBytes: number;
  publishedAt: string;
  notes: string;
  htmlUrl: string;
}

export interface AppUpdateCheckResult {
  installed: InstalledAppVersion;
  remote: RemoteAppRelease | null;
  hasUpdate: boolean;
  upToDate: boolean;
  error?: string;
}

export function isNativeAndroidUpdaterAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function getInstalledAppVersion(): Promise<InstalledAppVersion> {
  if (isNativeAndroidUpdaterAvailable()) {
    try {
      const info = await AppUpdaterNative.getAppVersion();
      return {
        versionName: String(info?.versionName || '5.5'),
        versionCode: Number(info?.versionCode) || 0,
        isNativeAndroid: true,
      };
    } catch {
      return {versionName: '5.5', versionCode: 0, isNativeAndroid: true};
    }
  }
  return {versionName: '5.5', versionCode: 0, isNativeAndroid: false};
}

function parseVersionCodeFromTagOrBody(tagName: string, body: string): number {
  const mBody = String(body || '').match(/VERSION_CODE\s*[:=]\s*(\d+)/i);
  if (mBody) return parseInt(mBody[1], 10) || 0;
  const mTag = String(tagName || '').match(/b(\d+)$/i);
  if (mTag) return parseInt(mTag[1], 10) || 0;
  return 0;
}

function parseSha256FromBody(body: string): string {
  const m = String(body || '').match(/SHA256\s*[:=]\s*([a-fA-F0-9]{64})/);
  return m ? m[1].toLowerCase() : '';
}

function cleanReleaseNotes(body: string): string {
  return String(body || '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*(VERSION_CODE|SHA256|BUILD_TYPE)\s*[:=]/i.test(line))
    .join('\n')
    .trim();
}

export async function checkForAppUpdate(): Promise<AppUpdateCheckResult> {
  const installed = await getInstalledAppVersion();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
  try {
    const res = await fetch(APP_UPDATE_RELEASES_API, {
      headers: {Accept: 'application/vnd.github+json'},
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (res.status === 404) {
      return {
        installed,
        remote: null,
        hasUpdate: false,
        upToDate: true,
        error: 'Aún no hay una versión publicada en GitHub Releases. Genera una APK desde Actions para publicar la primera versión.',
      };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const assets: any[] = Array.isArray(data?.assets) ? data.assets : [];
    const apkAsset = assets.find((a) => /\.apk$/i.test(String(a?.name || '')) && String(a?.browser_download_url || '').startsWith(APP_UPDATE_ALLOWED_PREFIX));
    if (!apkAsset) {
      return {
        installed,
        remote: null,
        hasUpdate: false,
        upToDate: true,
        error: 'La última publicación en GitHub no contiene un archivo APK válido.',
      };
    }

    const tagName = String(data?.tag_name || '').trim();
    const body = String(data?.body || '');
    const versionCode = parseVersionCodeFromTagOrBody(tagName, body);
    const sha256 = parseSha256FromBody(body);
    const versionName = String(data?.name || tagName || '5.5').replace(/^v/i, '').trim();
    const remote: RemoteAppRelease = {
      tagName,
      versionName,
      versionCode,
      apkName: String(apkAsset.name || 'MD-SUITE-MCL-V5.5.apk'),
      apkUrl: String(apkAsset.browser_download_url || ''),
      sha256,
      sizeBytes: Number(apkAsset.size) || 0,
      publishedAt: String(data?.published_at || ''),
      notes: cleanReleaseNotes(body),
      htmlUrl: String(data?.html_url || `https://github.com/${APP_UPDATE_REPO}/releases/latest`),
    };

    const hasUpdate = installed.isNativeAndroid
      ? installed.versionCode > 0
        ? remote.versionCode > installed.versionCode
        : remote.versionCode > 0
      : remote.versionCode > 0;

    return {
      installed,
      remote,
      hasUpdate,
      upToDate: !hasUpdate,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    return {
      installed,
      remote: null,
      hasUpdate: false,
      upToDate: false,
      error: isTimeout
        ? 'Tiempo de espera agotado al consultar GitHub. Revisa tu conexión e intenta de nuevo.'
        : `No se pudo consultar actualizaciones: ${err?.message || 'sin conexión'}`,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function installAppUpdate(remote: RemoteAppRelease): Promise<{started?: boolean; needsPermission?: boolean; fallbackBrowser?: boolean; message?: string}> {
  if (!remote.apkUrl.startsWith(APP_UPDATE_ALLOWED_PREFIX)) {
    throw new Error('URL de descarga bloqueada por seguridad (fuera del repositorio oficial).');
  }
  if (isNativeAndroidUpdaterAvailable()) {
    const res = await AppUpdaterNative.downloadAndInstall({
      url: remote.apkUrl,
      sha256: remote.sha256 || '',
      fileName: remote.apkName.replace(/[^A-Za-z0-9._-]/g, '_'),
    });
    return res;
  }
  window.open(remote.apkUrl, '_blank', 'noopener,noreferrer');
  return {fallbackBrowser: true, message: 'Descarga iniciada en el navegador'};
}
