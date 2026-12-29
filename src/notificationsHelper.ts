import {Capacitor, registerPlugin} from '@capacitor/core';

export const NOTIF_PREFS_KEY = 'md5_notif_prefs';
export const NOTIF_FIRED_KEY = 'md5_notif_fired';

export interface NotificationPrefs {
  enabled: boolean;
  sync9am: boolean;
  noPurchase10am: boolean;
  guides6pm: boolean;
  overdue48h: boolean;
  pendingGuides: boolean;
  backupErrors: boolean;
  tasksDue: boolean;
}

export const DEFAULT_NOTIF_PREFS: NotificationPrefs = {
  enabled: true,
  sync9am: true,
  noPurchase10am: true,
  guides6pm: true,
  overdue48h: true,
  pendingGuides: true,
  backupErrors: true,
  tasksDue: true,
};

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

interface LocalNotificationsPluginLike {
  checkPermissions(): Promise<{display?: string}>;
  requestPermissions(): Promise<{display?: string}>;
  createChannel?(options: {
    id: string;
    name: string;
    description?: string;
    importance?: number;
    visibility?: number;
    vibration?: boolean;
  }): Promise<void>;
  addListener?(
    eventName: 'localNotificationActionPerformed',
    listenerFunc: (event: {notification?: {extra?: Record<string, any>}}) => void,
  ): Promise<{remove: () => Promise<void>}>;
  schedule(options: {
    notifications: Array<{
      id: number;
      title: string;
      body: string;
      channelId?: string;
      schedule?: {at: Date; allowWhileIdle?: boolean};
      extra?: Record<string, any>;
    }>;
  }): Promise<void>;
  getPending?(): Promise<{notifications?: Array<{id: number}>}>;
  cancel(options: {notifications: Array<{id: number}>}): Promise<void>;
}

const LocalNotifications = registerPlugin<LocalNotificationsPluginLike>('LocalNotifications');

export const NOTIF_CHANNEL_ROUTINE = 'md_rutina';
export const NOTIF_CHANNEL_URGENT = 'md_urgente';

/** Días hábiles estrictamente de lunes a viernes (sin excluir días festivos). */
export function isMxBusinessDay(date: Date = new Date()): boolean {
  const dow = date.getDay(); // 0=Dom .. 6=Sáb
  return dow >= 1 && dow <= 5;
}

export function getUpcomingBusinessDaySlots(hour: number, minute: number, count = 10): Date[] {
  const slots: Date[] = [];
  const now = new Date();
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  if (cursor.getTime() <= now.getTime() + 30_000) {
    cursor.setDate(cursor.getDate() + 1);
  }
  let guard = 0;
  while (slots.length < count && guard < 60) {
    guard++;
    if (isMxBusinessDay(cursor)) {
      slots.push(new Date(cursor.getTime()));
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return slots;
}

export function getNotifPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(NOTIF_PREFS_KEY);
    if (!raw) return {...DEFAULT_NOTIF_PREFS};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {...DEFAULT_NOTIF_PREFS};
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      sync9am: typeof parsed.sync9am === 'boolean' ? parsed.sync9am : true,
      noPurchase10am: typeof parsed.noPurchase10am === 'boolean' ? parsed.noPurchase10am : true,
      guides6pm: typeof parsed.guides6pm === 'boolean' ? parsed.guides6pm : true,
      overdue48h: typeof parsed.overdue48h === 'boolean' ? parsed.overdue48h : true,
      pendingGuides: typeof parsed.pendingGuides === 'boolean' ? parsed.pendingGuides : true,
      backupErrors: typeof parsed.backupErrors === 'boolean' ? parsed.backupErrors : true,
      tasksDue: typeof parsed.tasksDue === 'boolean' ? parsed.tasksDue : true,
    };
  } catch {
    return {...DEFAULT_NOTIF_PREFS};
  }
}

export function saveNotifPrefs(partial: Partial<NotificationPrefs>): NotificationPrefs {
  const next: NotificationPrefs = {...getNotifPrefs(), ...partial};
  try {
    localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
  return next;
}

export function getNotifFiredMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(NOTIF_FIRED_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function markNotifFired(key: string, isoDate: string): void {
  try {
    const map = getNotifFiredMap();
    map[key] = isoDate;
    localStorage.setItem(NOTIF_FIRED_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function isAndroidNative(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

let _channelsInitialized = false;
export async function ensureAndroidNotificationChannels(): Promise<void> {
  if (!isAndroidNative() || _channelsInitialized) return;
  if (typeof LocalNotifications.createChannel !== 'function') return;
  _channelsInitialized = true;
  try {
    await LocalNotifications.createChannel({
      id: NOTIF_CHANNEL_ROUTINE,
      name: 'Recordatorios diarios (L–V)',
      description: 'Sincronización matutina, clientes sin compra y envío de guías.',
      importance: 3,
      visibility: 1,
      vibration: true,
    });
    await LocalNotifications.createChannel({
      id: NOTIF_CHANNEL_URGENT,
      name: 'Alertas prioritarias',
      description: 'Tareas vencidas, entregas +48h sin pago y SLA de Finanzas.',
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {
    _channelsInitialized = false;
  }
}

let _clickListenerBound = false;
export function registerAndroidNotificationClickHandler(onTap: (extra: Record<string, any>) => void): void {
  if (!isAndroidNative() || _clickListenerBound) return;
  if (typeof LocalNotifications.addListener !== 'function') return;
  _clickListenerBound = true;
  try {
    void LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      const extra = event?.notification?.extra;
      if (extra && typeof extra === 'object') {
        onTap(extra);
      }
    });
  } catch {
    _clickListenerBound = false;
  }
}

export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  if (isAndroidNative()) {
    try {
      const res = await LocalNotifications.checkPermissions();
      if (res?.display === 'granted') return 'granted';
      if (res?.display === 'denied') return 'denied';
      return 'default';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'default';
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (isAndroidNative()) {
    try {
      const res = await LocalNotifications.requestPermissions();
      if (res?.display === 'granted') return 'granted';
      if (res?.display === 'denied') return 'denied';
      return 'default';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    const res = await Notification.requestPermission();
    if (res === 'granted') return 'granted';
    if (res === 'denied') return 'denied';
    return 'default';
  } catch {
    return 'denied';
  }
}

export async function sendSystemNotification(payload: {
  title: string;
  body: string;
  tag?: string;
  tab?: string;
  action?: string;
  urgent?: boolean;
}): Promise<boolean> {
  const perm = await getNotificationPermissionState();
  if (perm !== 'granted') return false;

  if (isAndroidNative()) {
    try {
      await ensureAndroidNotificationChannels();
      const id = 9000 + (Math.floor(Date.now() / 1000) % 900);
      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title: payload.title,
            body: payload.body,
            channelId: payload.urgent ? NOTIF_CHANNEL_URGENT : NOTIF_CHANNEL_ROUTINE,
            schedule: {at: new Date(Date.now() + 1000), allowWhileIdle: true},
            extra: {tab: payload.tab || 'asesor', action: payload.action || ''},
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  // Prefer Service Worker showNotification (required on Android Chrome & iOS 16.4+ PWA)
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(payload.title, {
          body: payload.body,
          tag: payload.tag || 'md-suite-alert',
          icon: 'pwa-192x192.png',
          badge: 'pwa-192x192.png',
          data: {url: payload.tab ? `./?tab=${encodeURIComponent(payload.tab)}` : './'},
        });
        return true;
      }
    }
  } catch {
    // fallback below
  }

  try {
    if (typeof Notification !== 'undefined') {
      new Notification(payload.title, {
        body: payload.body,
        tag: payload.tag || 'md-suite-alert',
        icon: 'pwa-192x192.png',
      });
      return true;
    }
  } catch {
    // blocked by browser
  }
  return false;
}

const SCHEDULED_IDS_BASE = {
  sync9am: 3000,
  noPurchase10am: 1000,
  guides6pm: 2000,
  tasks845am: 4000,
};

export async function scheduleAndroidBusinessNotifications(options: {
  prefs: NotificationPrefs;
  noPurchaseCount: number;
  todayGuidesCount: number;
  pendingGuidesCount: number;
  tasksOverdueCount?: number;
  tasksTodayCount?: number;
}): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    await ensureAndroidNotificationChannels();

    // Cancel previously scheduled recurring business-day notifications
    const toCancel: Array<{id: number}> = [];
    for (let i = 0; i < 12; i++) {
      toCancel.push({id: SCHEDULED_IDS_BASE.noPurchase10am + i});
      toCancel.push({id: SCHEDULED_IDS_BASE.guides6pm + i});
      toCancel.push({id: SCHEDULED_IDS_BASE.sync9am + i});
      toCancel.push({id: SCHEDULED_IDS_BASE.tasks845am + i});
    }
    try {
      await LocalNotifications.cancel({notifications: toCancel});
    } catch {
      // safe if none existed
    }

    if (!options.prefs.enabled) return true;
    const perm = await getNotificationPermissionState();
    if (perm !== 'granted') return false;

    const notifications: Array<{
      id: number;
      title: string;
      body: string;
      channelId: string;
      schedule: {at: Date; allowWhileIdle: boolean};
      extra: Record<string, any>;
    }> = [];

    const tasksOverdue = Number(options.tasksOverdueCount || 0);
    const tasksToday = Number(options.tasksTodayCount || 0);

    if (options.prefs.tasksDue) {
      const slots845 = getUpcomingBusinessDaySlots(8, 45, 10);
      const firstBody =
        tasksOverdue > 0
          ? `Tienes ${tasksOverdue} tarea${tasksOverdue === 1 ? '' : 's'} vencida${tasksOverdue === 1 ? '' : 's'} y ${tasksToday} para hoy. Toca para abrir Jornada.`
          : tasksToday > 0
            ? `Tienes ${tasksToday} actividad${tasksToday === 1 ? '' : 'es'} programada${tasksToday === 1 ? '' : 's'} para hoy en tu Jornada.`
            : 'Revisa tu Jornada de Hoy en Asesor para dar seguimiento a clientes y pendientes.';
      slots845.forEach((dt, idx) => {
        const isFirst = idx === 0;
        notifications.push({
          id: SCHEDULED_IDS_BASE.tasks845am + idx,
          title: isFirst && tasksOverdue > 0 ? '🔥 MD SUITE · Tareas pendientes (8:45 a.m.)' : '🗓️ MD SUITE · Jornada de Hoy (8:45 a.m.)',
          body: isFirst ? firstBody : 'Revisa tus actividades y seguimientos pendientes del día en Asesor → Jornada.',
          channelId: isFirst && tasksOverdue > 0 ? NOTIF_CHANNEL_URGENT : NOTIF_CHANNEL_ROUTINE,
          schedule: {at: dt, allowWhileIdle: true},
          extra: {tab: 'asesor', action: 'ASESOR_JORNADA'},
        });
      });
    }

    if (options.prefs.sync9am) {
      const slots9 = getUpcomingBusinessDaySlots(9, 0, 10);
      slots9.forEach((dt, idx) => {
        notifications.push({
          id: SCHEDULED_IDS_BASE.sync9am + idx,
          title: 'MD SUITE · Revisión 9:00 a.m.',
          body: 'Abre la app para verificar tus cargas automáticas actualizadas de hoy.',
          channelId: NOTIF_CHANNEL_ROUTINE,
          schedule: {at: dt, allowWhileIdle: true},
          extra: {tab: 'cargas', action: ''},
        });
      });
    }

    if (options.prefs.noPurchase10am) {
      const slots10 = getUpcomingBusinessDaySlots(10, 0, 10);
      const firstBody10 =
        options.noPurchaseCount > 0
          ? `Tienes ${options.noPurchaseCount} cliente${options.noPurchaseCount === 1 ? '' : 's'} sin compras registradas en el mes. Revisa tu seguimiento.`
          : 'Revisa en Ventas qué clientes aún no registran compras en el mes.';
      slots10.forEach((dt, idx) => {
        notifications.push({
          id: SCHEDULED_IDS_BASE.noPurchase10am + idx,
          title: 'MD SUITE · Clientes sin compras (10:00 a.m.)',
          body: idx === 0 ? firstBody10 : 'Revisa en Ventas qué clientes de tu cartera aún no registran compras este mes.',
          channelId: NOTIF_CHANNEL_ROUTINE,
          schedule: {at: dt, allowWhileIdle: true},
          extra: {tab: 'ventas', action: ''},
        });
      });
    }

    if (options.prefs.guides6pm) {
      const slots18 = getUpcomingBusinessDaySlots(18, 0, 10);
      const firstBody18 =
        options.todayGuidesCount > 0
          ? `Recuerda enviar las ${options.todayGuidesCount} guía${options.todayGuidesCount === 1 ? '' : 's'} generada${options.todayGuidesCount === 1 ? '' : 's'} hoy a tus clientes.`
          : options.pendingGuidesCount > 0
            ? `Recuerda enviar las guías generadas a tus clientes. Hay ${options.pendingGuidesCount} entrega${options.pendingGuidesCount === 1 ? '' : 's'} en seguimiento.`
            : 'Recuerda enviar las guías de paquetería generadas hoy a tus clientes.';
      slots18.forEach((dt, idx) => {
        notifications.push({
          id: SCHEDULED_IDS_BASE.guides6pm + idx,
          title: 'MD SUITE · Enviar guías a clientes (6:00 p.m.)',
          body: idx === 0 ? firstBody18 : 'Recuerda confirmar y enviar a tus clientes las guías de paquetería generadas hoy.',
          channelId: NOTIF_CHANNEL_ROUTINE,
          schedule: {at: dt, allowWhileIdle: true},
          extra: {tab: 'envios', action: ''},
        });
      });
    }

    if (notifications.length > 0) {
      await LocalNotifications.schedule({notifications});
    }
    return true;
  } catch {
    return false;
  }
}
