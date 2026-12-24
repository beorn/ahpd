import { randomUUID } from 'node:crypto';
import type { ListDeclaration, ListKind, ListQuery, ListRow, Principal } from '@ahpd/sdk';
import type { MessagingStore } from './store.js';
import type { ContactRecord } from './types.js';

const readerTeams = (reader: Principal): string[] =>
  [...new Set((reader.memberships ?? []).map((one) => one.split(':')[0] ?? '').filter((one) => one !== ''))];

export const CONTACTS_CHANNEL = 'x-ahpd-contacts';
export const CONTACT_LIST = 'contact';
export const CONTACT_KIND = 'contact';

export const contactListDeclaration = (): ListDeclaration => ({
  name: CONTACT_LIST,
  channel: CONTACTS_CHANNEL,
  title: 'Contacts',
  description: 'External contacts across messaging platforms (WhatsApp, Telegram, Instagram, Messenger, webchat).',
  icon: 'contacts',
  filters: [
    { field: 'verified', type: 'boolean' },
    { field: 'optedOut', type: 'boolean' },
  ],
  search: ['name', 'phone', 'username', 'externalUserId'],
  sorts: ['name', 'lastSpoke', 'updatedAt'],
  defaultSort: '-lastSpoke',
  display: {
    layout: 'list',
    placement: 'primary',
    title: 'name',
    subtitle: 'phone',
    timestamp: 'lastSpoke',
    badge: 'platform',
    meta: ['connectorId', 'username'],
  },
});

const canSeeOwner = (owner: string | undefined, reader: Principal | undefined): boolean => {
  if (reader === undefined) return true;
  if (owner === undefined || owner === 'host') return true;
  if (owner === `user:${reader.id}`) return true;
  if (owner.startsWith('team:') && readerTeams(reader).includes(owner.slice(5))) return true;
  return reader.can('contact:read') === true || reader.can('*:*') === true;
};

const toRow = (contact: ContactRecord): ListRow => ({
  id: contact.id,
  ...(contact.owner === undefined ? {} : { owner: contact.owner }),
  record: {
    platform: contact.platform,
    connectorId: contact.connectorId,
    externalUserId: contact.externalUserId,
    phone: contact.phone ?? '',
    name: contact.name,
    username: contact.username ?? '',
    tags: contact.tags,
    vars: contact.vars,
    client: contact.client ?? '',
    verified: contact.verified,
    optedOut: contact.optedOut,
    lastSpoke: contact.lastSpoke,
    updatedAt: contact.updatedAt,
  },
});

const matchesQuery = (contact: ContactRecord, query: ListQuery): boolean => {
  for (const [field, values] of Object.entries(query.filters)) {
    if (values.length === 0) continue;
    if (field === 'verified' && !values.includes(String(contact.verified))) return false;
    if (field === 'optedOut' && !values.includes(String(contact.optedOut))) return false;
  }
  if (query.search !== undefined && query.search.trim() !== '') {
    const q = query.search.trim().toLowerCase();
    const hay = [contact.name, contact.phone ?? '', contact.username ?? '', contact.externalUserId, ...contact.tags]
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
};

const sortContacts = (list: ContactRecord[], sort: string | undefined): ContactRecord[] => {
  const key = sort ?? '-lastSpoke';
  const desc = key.startsWith('-');
  const field = desc ? key.slice(1) : key;
  return [...list].sort((a, b) => {
    const av = field === 'name' ? a.name : field === 'updatedAt' ? a.updatedAt : a.lastSpoke;
    const bv = field === 'name' ? b.name : field === 'updatedAt' ? b.updatedAt : b.lastSpoke;
    return desc ? bv.localeCompare(av) : av.localeCompare(bv);
  });
};

export interface ContactKindCallbacks {
  onChanged(id: string): void;
  onStartConversation?(contact: ContactRecord): Promise<string>;
}

export function contactKind(store: MessagingStore, callbacks: ContactKindCallbacks): ListKind {
  return {
    channel: CONTACTS_CHANNEL,
    name: CONTACT_KIND,
    title: 'Contact',
    description: 'An external messaging contact (participant contact:<id>).',
    class: 'data',
    schema: {
      type: 'object',
      properties: {
        platform: { type: 'string', title: 'Platform' },
        connectorId: { type: 'string', title: 'Connector' },
        externalUserId: { type: 'string', title: 'External User ID' },
        phone: { type: 'string', title: 'Phone' },
        name: { type: 'string', title: 'Name' },
        username: { type: 'string', title: 'Username' },
        tags: { type: 'array', items: { type: 'string' }, title: 'Tags' },
        vars: { type: 'object', title: 'Variables' },
        client: { type: 'string', title: 'CRM Client URI' },
        verified: { type: 'boolean', title: 'Verified' },
        optedOut: { type: 'boolean', title: 'Opted Out' },
        lastSpoke: { type: 'string', title: 'Last Spoke' },
        updatedAt: { type: 'string', title: 'Updated At' },
      },
      required: ['platform', 'connectorId', 'externalUserId', 'name'],
    },
    operations: [
      { id: 'tag', label: 'Set tags', input: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } } }, required: ['tags'] } },
      { id: 'verify', label: 'Verify contact', offered: (record) => record['verified'] !== true },
      { id: 'unverify', label: 'Unverify contact', offered: (record) => record['verified'] === true },
      { id: 'block', label: 'Opt out', offered: (record) => record['optedOut'] !== true },
      { id: 'unblock', label: 'Opt back in', offered: (record) => record['optedOut'] === true },
      { id: 'open', label: 'Open conversation' },
    ],
    rows: {
      list: async (query, _instance, reader) => {
        const all = (await store.listContacts())
          .filter((one) => canSeeOwner(one.owner, reader))
          .filter((one) => matchesQuery(one, query));
        return sortContacts(all, query.sort).map(toRow);
      },
      read: async (id, _instance, reader) => {
        const found = await store.getContact(id);
        if (found === undefined || !canSeeOwner(found.owner, reader)) return undefined;
        return toRow(found);
      },
    },
    invoke: async (operation, row, input) => {
      const now = new Date().toISOString();
      if (operation === 'create') {
        const id = `c-${randomUUID().slice(0, 12)}`;
        const record: ContactRecord = {
          id,
          platform: String(input?.['platform'] ?? 'whatsapp'),
          connectorId: String(input?.['connectorId'] ?? ''),
          externalUserId: String(input?.['externalUserId'] ?? ''),
          ...(typeof input?.['phone'] === 'string' && input['phone'] !== '' ? { phone: input['phone'] } : {}),
          name: String(input?.['name'] ?? input?.['externalUserId'] ?? 'Contact'),
          ...(typeof input?.['username'] === 'string' && input['username'] !== '' ? { username: input['username'] } : {}),
          tags: Array.isArray(input?.['tags']) ? input['tags'].map(String) : [],
          vars: typeof input?.['vars'] === 'object' && input['vars'] !== null ? input['vars'] as Record<string, unknown> : {},
          ...(typeof input?.['client'] === 'string' && input['client'] !== '' ? { client: input['client'] } : {}),
          verified: input?.['verified'] === true,
          optedOut: input?.['optedOut'] === true,
          lastSpoke: now,
          createdAt: now,
          updatedAt: now,
        };
        await store.saveContact(record);
        callbacks.onChanged(id);
        return id;
      }
      if (row === undefined) throw new Error(`Contact row is required for ${operation}`);
      const existing = await store.getContact(row.id);
      if (existing === undefined) throw new Error(`Contact ${row.id} not found`);

      if (operation === 'remove') {
        await store.deleteContact(row.id);
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'update') {
        const updated: ContactRecord = {
          ...existing,
          ...(typeof input?.['name'] === 'string' ? { name: input['name'] } : {}),
          ...(typeof input?.['phone'] === 'string' && input['phone'] !== '' ? { phone: input['phone'] } : {}),
          ...(typeof input?.['username'] === 'string' && input['username'] !== '' ? { username: input['username'] } : {}),
          ...(Array.isArray(input?.['tags']) ? { tags: input['tags'].map(String) } : {}),
          ...(typeof input?.['vars'] === 'object' && input['vars'] !== null ? { vars: { ...existing.vars, ...(input['vars'] as Record<string, unknown>) } } : {}),
          ...(typeof input?.['client'] === 'string' && input['client'] !== '' ? { client: input['client'] } : {}),
          ...(typeof input?.['verified'] === 'boolean' ? { verified: input['verified'] } : {}),
          ...(typeof input?.['optedOut'] === 'boolean' ? { optedOut: input['optedOut'] } : {}),
          updatedAt: now,
        };
        if (input?.['phone'] === '') delete updated.phone;
        if (input?.['username'] === '') delete updated.username;
        if (input?.['client'] === '') delete updated.client;
        await store.saveContact(updated);
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'tag') {
        const tags = Array.isArray(input?.['tags']) ? [...new Set(input['tags'].map(String))] : existing.tags;
        await store.saveContact({ ...existing, tags, updatedAt: now });
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'verify') {
        const verified = typeof input?.['verified'] === 'boolean' ? input['verified'] : true;
        await store.saveContact({ ...existing, verified, updatedAt: now });
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'unverify') {
        await store.saveContact({ ...existing, verified: false, updatedAt: now });
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'block') {
        const optedOut = typeof input?.['optedOut'] === 'boolean' ? input['optedOut'] : true;
        await store.saveContact({ ...existing, optedOut, updatedAt: now });
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'unblock') {
        await store.saveContact({ ...existing, optedOut: false, updatedAt: now });
        callbacks.onChanged(row.id);
        return;
      }
      if (operation === 'open') {
        if (callbacks.onStartConversation === undefined) throw new Error('Starting conversations is not available');
        return await callbacks.onStartConversation(existing);
      }
      throw new Error(`Unknown contact operation: ${operation}`);
    },
  };
}
