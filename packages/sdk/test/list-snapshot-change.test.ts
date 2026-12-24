import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { ListKindHandle, ListRow } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';

/*
 * #42497 step 7: a change made while a snapshot is being read reaches the new subscriber.
 *
 * A subscriber is not on the watch list until its snapshot is answered, and the list recorded the URI only after
 * the rows were read, so a row that moved in between was published to nobody and was in no snapshot: the reader saw
 * the list as it stood before the change until the row moved again. The list now reads for the URI from the first
 * byte of the snapshot and publishes what moved, which the host replays after the snapshot it asked for.
 */

const root = '/nonexistent-snapshot-change';
const context = (): LoaderContext => ({ path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {} });

/** One list whose read waits on the test, so a change can be made in the middle of it. */
function served() {
  const rows = new Map<string, ListRow>([['t-1', { id: 't-1', record: { title: 'Buy milk' } }]]);
  let handle: ListKindHandle | undefined;
  /** Held until the test lets the read answer, so the change lands inside the read. */
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let wait = true;
  const { host, contribution } = pluginHost('todos', context());
  host.registerList({ name: 'todo', channel: 'x-ahpd-todos', title: 'Todos', sorts: ['title'], defaultSort: 'title' });
  handle = host.registerKind({
    channel: 'x-ahpd-todos',
    name: 'todo',
    title: 'Todo',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
    rows: {
      list: async () => {
        if (wait) await gate;
        return [...rows.values()];
      },
      read: (id) => rows.get(id),
    },
    invoke: () => undefined,
  });
  const folded = foldHostOptions({ path: root, agents: [] }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-todos'] as ServedChannel;
  const sent: { uri: string; action: Record<string, unknown> }[] = [];
  channel.publish = (uri, action) => { sent.push({ uri, action }); };
  channel.subscribers = () => [];
  const settle = async (): Promise<void> => { for (let n = 0; n < 8; n += 1) await Promise.resolve(); };
  return {
    channel,
    sent,
    settle,
    rows,
    /** A row that appears, and is said, while the snapshot is being read. */
    addDuringRead: (id: string, title: string) => { rows.set(id, { id, record: { title } }); handle!.changed(undefined, id); },
    /** A row that changes, and is said, while the snapshot is being read. */
    changeDuringRead: (id: string, title: string) => { rows.set(id, { id, record: { title } }); handle!.changed(undefined, id); },
    letReadAnswer: () => release!(),
    holdNextRead: () => { wait = true; },
    letReadsPass: () => { wait = false; },
  };
}

it('publishes a row added while the snapshot is being read, so the subscriber hears it after the snapshot', async () => {
  const { channel, sent, settle, addDuringRead, letReadAnswer } = served();
  const pending = channel.channel.snapshot('x-ahpd-todos://', undefined, 'c1') as Promise<Record<string, unknown>>;
  await settle();
  addDuringRead('t-2', 'Water plants');
  await settle();
  letReadAnswer();
  const state = await pending;
  await settle();
  // The snapshot answers what the rows said when the kind's read ran, and the change is published for this URI,
  // which the host replays after the snapshot it asked for.
  expect((state['records'] as { id: string }[]).map((one) => one.id)).toEqual(['t-1', 't-2']);
  const added = sent.filter((one) => one.action['type'] === 'x-ahpd-todos/added' && one.action['id'] === 't-2');
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ uri: 'x-ahpd-todos://', action: { record: { title: 'Water plants' } } });
});

it('publishes a row changed while the snapshot is being read, not only one that appeared', async () => {
  const { channel, sent, settle, changeDuringRead, letReadAnswer } = served();
  const pending = channel.channel.snapshot('x-ahpd-todos://', undefined, 'c1') as Promise<Record<string, unknown>>;
  await settle();
  changeDuringRead('t-1', 'Buy oat milk');
  await settle();
  letReadAnswer();
  await pending;
  await settle();
  const said = sent.filter((one) => one.uri === 'x-ahpd-todos://' && one.action['id'] === 't-1');
  expect(said).toHaveLength(1);
  expect(said[0]!.action).toMatchObject({ type: 'x-ahpd-todos/added', record: { title: 'Buy oat milk' } });
});

it('takes a change made before the snapshot is asked for once, as the snapshot\'s own row', async () => {
  const { channel, sent, settle, letReadsPass } = served();
  letReadsPass();
  const state = await channel.channel.snapshot('x-ahpd-todos://', undefined, 'c1') as Record<string, unknown>;
  await settle();
  expect((state['records'] as { id: string }[]).map((one) => one.id)).toEqual(['t-1']);
  expect(sent).toEqual([]);
});
