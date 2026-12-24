import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ListDeclaration, ListKind, ListRow, PluginHost } from '@ahpd/sdk';
import type { FlowDefinition } from './types.js';
import { flowSchema } from './schema.js';
import { checkFlowLinks, validateFlow } from './validate.js';

export const FLOWS_CHANNEL = 'x-ahpd-flows';
export const FLOW_LIST = 'flow';
export const FLOW_KIND = 'flow';

export interface FlowStore {
  dir: string;
  list(): Promise<FlowDefinition[]>;
  get(id: string): Promise<FlowDefinition | undefined>;
  save(flow: FlowDefinition): Promise<void>;
  remove(id: string): Promise<void>;
}

const stripScheme = (id: string): string =>
  id.startsWith('flow://') ? id.slice('flow://'.length).trim() : id.trim();

export function createFlowStore(host: PluginHost, dir: string): FlowStore {
  const parseContent = (raw: string, filename: string): FlowDefinition | undefined => {
    try {
      const parsed = filename.endsWith('.json')
        ? JSON.parse(raw) as FlowDefinition
        : host.parseYaml(raw) as FlowDefinition;
      if (typeof parsed !== 'object' || parsed === null) return undefined;
      const validation = validateFlow(parsed);
      if (!validation.ok) {
        host.problem(`flow ${filename}: ${validation.errors.join('; ')}`);
        return undefined;
      }
      return parsed;
    }
    catch (error) {
      host.problem(`flow ${filename}: failed to parse: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  return {
    dir,
    list: async () => {
      let entries: string[];
      try { entries = (await readdir(dir)).filter((one) => one.endsWith('.yaml') || one.endsWith('.yml') || one.endsWith('.json')).sort(); }
      catch { return []; }
      const out: FlowDefinition[] = [];
      for (const file of entries) {
        try {
          const raw = await readFile(join(dir, file), 'utf8');
          const flow = parseContent(raw, file);
          if (flow !== undefined) out.push(flow);
        }
        catch { /* skip unreadable */ }
      }
      return out;
    },
    get: async (rawId) => {
      const id = stripScheme(rawId);
      for (const ext of ['.yaml', '.yml', '.json']) {
        const file = join(dir, `${id}${ext}`);
        try {
          const raw = await readFile(file, 'utf8');
          const parsed = parseContent(raw, `${id}${ext}`);
          if (parsed !== undefined) return parsed;
        }
        catch { /* try next extension */ }
      }
      return undefined;
    },
    save: async (flow) => {
      const check = validateFlow(flow);
      if (!check.ok) throw new Error(`Invalid flow ${flow.id}: ${check.errors.join('; ')}`);
      await mkdir(dir, { recursive: true });
      let text: string;
      try { text = host.stringifyYaml(flow); }
      catch { text = JSON.stringify(flow, null, 2); }
      await writeFile(join(dir, `${flow.id}.yaml`), text, 'utf8');
    },
    remove: async (rawId) => {
      const id = stripScheme(rawId);
      for (const ext of ['.yaml', '.yml', '.json']) {
        try { await rm(join(dir, `${id}${ext}`)); }
        catch { /* ignore ENOENT */ }
      }
    },
  };
}

export const flowListDeclaration = (): ListDeclaration => ({
  name: FLOW_LIST,
  channel: FLOWS_CHANNEL,
  title: 'Flows',
  description: 'Deterministic chatbot menus and workflows executed by @ahpd/flow.',
  icon: 'flows',
  search: ['id', 'title', 'description'],
  sorts: ['id', 'title'],
  defaultSort: 'id',
  display: {
    layout: 'list',
    placement: 'secondary',
    title: 'title',
    subtitle: 'description',
    meta: ['entry', 'nodeCount'],
  },
});

/** The link problems that touch flow `id`: its own `flow` nodes, and the nodes of other flows that go to it. */
export const linkProblemsOf = async (store: FlowStore, id: string): Promise<string[]> =>
  checkFlowLinks(await store.list())
    .filter((one) => one.flow === id || one.target === id)
    .map((one) => one.problem);

export function flowKind(store: FlowStore, onChanged: (id: string) => void, onLinks: (problems: string[]) => void = () => {}): ListKind {
  const toRow = (flow: FlowDefinition): ListRow => ({
    id: flow.id,
    ...(flow.owner === undefined ? {} : { owner: flow.owner }),
    record: {
      id: flow.id,
      title: flow.title ?? flow.id,
      description: flow.description ?? '',
      ...(flow.owner === undefined ? {} : { owner: flow.owner }),
      ...(flow.locale === undefined ? {} : { locale: flow.locale }),
      entry: flow.entry,
      nodeCount: Object.keys(flow.nodes).length,
      nodes: flow.nodes,
    },
  });

  return {
    channel: FLOWS_CHANNEL,
    name: FLOW_KIND,
    title: 'Flow',
    description: 'A deterministic flow definition stored in YAML or JSON.',
    class: 'data',
    schema: flowSchema,
    operations: [
      { id: 'validate', label: 'Validate flow' },
    ],
    rows: {
      list: async (query) => {
        const all = await store.list();
        const filtered = query.search
          ? all.filter((f) => `${f.id} ${f.title ?? ''} ${f.description ?? ''}`.toLowerCase().includes(query.search!.toLowerCase()))
          : all;
        return filtered.map(toRow);
      },
      read: async (id) => {
        const found = await store.get(id);
        return found === undefined ? undefined : toRow(found);
      },
    },
    invoke: async (operation, row, input) => {
      if (operation === 'create' || operation === 'update') {
        const def: FlowDefinition = {
          id: String(input?.['id'] ?? row?.id ?? ''),
          ...(typeof input?.['title'] === 'string' ? { title: input['title'] } : {}),
          ...(typeof input?.['description'] === 'string' ? { description: input['description'] } : {}),
          ...(typeof input?.['owner'] === 'string' && input['owner'] !== '' ? { owner: input['owner'] } : {}),
          ...(typeof input?.['locale'] === 'string' && input['locale'] !== '' ? { locale: input['locale'] } : {}),
          entry: String(input?.['entry'] ?? ''),
          nodes: (input?.['nodes'] ?? {}) as FlowDefinition['nodes'],
        };
        await store.save(def);
        onChanged(def.id);
        onLinks(await linkProblemsOf(store, def.id));
        return def.id;
      }
      if (row === undefined) throw new Error(`Flow row required for ${operation}`);
      if (operation === 'remove') {
        await store.remove(row.id);
        onChanged(row.id);
        onLinks(await linkProblemsOf(store, row.id));
        return;
      }
      if (operation === 'validate') {
        const found = await store.get(row.id);
        if (found === undefined) throw new Error(`Flow ${row.id} not found`);
        const res = validateFlow(found);
        if (!res.ok) throw new Error(res.errors.join('; '));
        const links = (await linkProblemsOf(store, row.id)).filter((one) => one.startsWith(`Flow ${row.id} `));
        if (links.length > 0) throw new Error(links.join('; '));
        return `Flow ${row.id} is valid (${Object.keys(found.nodes).length} nodes).`;
      }
      throw new Error(`Unknown flow operation: ${operation}`);
    },
  };
}
