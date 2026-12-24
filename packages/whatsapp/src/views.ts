import type { PluginView, ViewHandle } from '@ahpd/sdk';

/** Maximum recent webhook events / alerts kept per WhatsApp connector view. */
export const MAX_WEBHOOK_ALERTS = 10;

export interface WebhookAlertItem {
  /** Short badge/status heading, e.g. `401 · Auth failed` or `200 · Delivered`. */
  status: string;
  /** Human-readable detail including incoming `phone_number_id` when available. */
  detail: string;
  /** ISO timestamp of when the webhook request hit `/plugins/whatsapp`. */
  at: string;
}

export interface WebhookViewData {
  phoneNumberId: string;
  webhookPath: string;
  lastStatus: string;
  alerts: WebhookAlertItem[];
}

/**
 * Live connector `main` view showing the connector's Phone Number ID, webhook path,
 * latest webhook status, and the last 10 webhook alerts (401/403 auth failures,
 * unmatched `phone_number_id` notices, ingest errors, and deliveries).
 */
export const WHATSAPP_WEBHOOK_VIEW: PluginView = {
  root: 'root',
  components: {
    root: { id: 'root', component: 'Column', children: ['phone', 'path', 'lastStatus', 'sep', 'heading', 'alerts'] },
    phone: { id: 'phone', component: 'KeyValue', label: 'Phone Number ID', value: { path: '/phoneNumberId' } },
    path: { id: 'path', component: 'KeyValue', label: 'Webhook Path', value: { path: '/webhookPath' } },
    lastStatus: { id: 'lastStatus', component: 'KeyValue', label: 'Last Webhook', value: { path: '/lastStatus' } },
    sep: { id: 'sep', component: 'Divider' },
    heading: { id: 'heading', component: 'Text', text: 'Recent webhook alerts (last 10)' },
    alerts: { id: 'alerts', component: 'List', children: { path: '/alerts', componentId: 'alertRow' } },
    alertRow: { id: 'alertRow', component: 'Column', children: ['alertTop', 'alertDetail'] },
    alertTop: { id: 'alertTop', component: 'KeyValue', label: { path: 'status' }, child: 'alertAt' },
    alertAt: { id: 'alertAt', component: 'DateTime', value: { path: 'at' }, format: 'auto' },
    alertDetail: { id: 'alertDetail', component: 'Text', text: { path: 'detail' } },
  },
};

export interface WebhookMonitor {
  /** Attach an open connector's `ViewHandle` and render its current state. */
  attach(connectorId: string, phoneNumberId: string, view: ViewHandle | undefined): void;
  /** Detach a connector's view when closed. */
  detach(connectorId: string): void;
  /**
   * Record a webhook alert/event for specific connector IDs, or for ALL open connectors
   * when `connectorIds` is omitted / empty (e.g. a 401/403 or unmatched `phone_number_id`
   * that couldn't be attributed to a single connector).
   */
  record(entry: Omit<WebhookAlertItem, 'at'> & { at?: string }, connectorIds?: readonly string[]): void;
  /** Inspect recorded alerts for one connector (primarily for tests). */
  list(connectorId: string): WebhookAlertItem[];
}

export function createWebhookMonitor(): WebhookMonitor {
  const handles = new Map<string, { phoneNumberId: string; view: ViewHandle | undefined }>();
  const history = new Map<string, WebhookAlertItem[]>();
  const globalRecent: WebhookAlertItem[] = [];

  const dataFor = (connectorId: string, phoneNumberId: string): WebhookViewData => {
    const alerts = history.get(connectorId) ?? globalRecent.slice(0, MAX_WEBHOOK_ALERTS);
    return {
      phoneNumberId: phoneNumberId || '(not set)',
      webhookPath: '/plugins/whatsapp',
      lastStatus: alerts[0]?.status ?? 'Waiting for webhooks',
      alerts,
    };
  };

  const push = (connectorId: string): void => {
    const entry = handles.get(connectorId);
    if (entry?.view === undefined) return;
    entry.view.setViewData('/', dataFor(connectorId, entry.phoneNumberId));
  };

  return {
    attach: (connectorId, phoneNumberId, view) => {
      handles.set(connectorId, { phoneNumberId, view });
      if (!history.has(connectorId) && globalRecent.length > 0) {
        history.set(connectorId, [...globalRecent]);
      }
      if (view !== undefined) {
        view.showView({
          ...WHATSAPP_WEBHOOK_VIEW,
          dataModel: dataFor(connectorId, phoneNumberId) as unknown as Record<string, unknown>,
        });
      }
    },

    detach: (connectorId) => {
      handles.delete(connectorId);
    },

    record: (entry, connectorIds) => {
      const item: WebhookAlertItem = {
        status: entry.status,
        detail: entry.detail,
        at: entry.at ?? new Date().toISOString(),
      };
      const targets = connectorIds !== undefined && connectorIds.length > 0
        ? connectorIds
        : [...handles.keys()];

      if (connectorIds === undefined || connectorIds.length === 0) {
        globalRecent.unshift(item);
        if (globalRecent.length > MAX_WEBHOOK_ALERTS) globalRecent.length = MAX_WEBHOOK_ALERTS;
      }

      for (const id of targets) {
        const list = history.get(id) ?? [];
        list.unshift(item);
        if (list.length > MAX_WEBHOOK_ALERTS) list.length = MAX_WEBHOOK_ALERTS;
        history.set(id, list);
        push(id);
      }
    },

    list: (connectorId) => [...(history.get(connectorId) ?? [])],
  };
}
