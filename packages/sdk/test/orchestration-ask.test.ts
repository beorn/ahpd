import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT, createHost } from '../src/host.js';
import { hostTools } from '../src/tools/index.js';
import { hello, root } from './users-gate-helpers.js';
import { builtCount, builtServer, claude, machine, peer, resetSdk, sessionQueries, settle } from './support/host.js';
import type { HostOptions } from '../src/types/host.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A session tool at a full budget asks the person in the calling chat.
 *
 * The question is the host's own: `chat/inputRequested` on the chat the call
 * runs in, answered by a `chat/inputCompleted` a client sends. What is under
 * test is the gate: one question per budget and limit, the three answers VS
 * Code offers, the allowance an answer buys, and the refusal where there is
 * nobody to ask.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L48-L196
 */

describe('a full budget asks the person', () => {
  type Answer = { content: { text: string }[]; isError?: boolean };
  type Tool = { name: string; handler: (input: unknown) => Promise<Answer> };
  type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

  /** Every host a case made, closed after it, as the case's sessions and timers go with it. */
  const hosts: ReturnType<typeof createHost>[] = [];
  afterEach(async () => {
    await Promise.all(hosts.splice(0).map((host) => host.close()));
  });

  /** One session's tools, as the model of the session at `index` reaches them. */
  const toolsOf = (index: number): Record<string, Tool> => {
    const host = builtServer('host', index) as { tools: Tool[] } | undefined;
    return Object.fromEntries((host?.tools ?? []).map((one) => [one.name, one]));
  };
  const call = async (name: string, input: unknown, index: number): Promise<Answer> => {
    const tool = toolsOf(index)[name];
    if (!tool) throw new Error(`no ${name}`);
    return tool.handler(input);
  };
  const said = (one: Answer): string => one.content[0]?.text ?? '';

  /** A host and a client on it, with the actions the client is told. */
  const topped = async (extra: Partial<HostOptions> = {}): Promise<{ client: Client; p: ReturnType<typeof peer> }> => {
    const host = createHost({
      path: root, agents: [claude({ paths: [root] })], ...machine(), tools: hostTools(),
      sleepAfterMinutes: 0, ...extra,
    });
    hosts.push(host);
    const p = peer();
    const client = host.accept(p);
    await hello(client);
    return { client, p };
  };
  const top = async (extra: Partial<HostOptions> = {}): Promise<Client> => (await topped(extra)).client;

  /** The chat the host minted for a session, read off its state as a client reads it. */
  const mintedChat = async (client: Client, uri: string): Promise<string> =>
    ((await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat);

  /** A session on this host, its first turn answered, and the tools its own model reaches. */
  const started = async (client: Client, name: string): Promise<{ held: string; at: number }> => {
    await client.handle({ method: 'createSession', params: { channel: `ahp-session:/${name}`, provider: 'claude' } });
    await settle(8);
    const at = builtCount('host') - 1;
    const chat = await mintedChat(client, `ahp-session:/${name}`);
    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'first', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } } },
    });
    await settle(8);
    const cli = sessionQueries().at(-1);
    cli?.frames.push({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1 });
    cli?.wake?.();
    if (cli !== undefined) cli.wake = undefined;
    await settle(8);
    return { held: `ahp-session:/${name}`, at };
  };

  /** One session's tools send a message to another, which is where a send goes. */
  const telling = (at: number, to: string, message: string): Promise<Answer> =>
    call('send_message', { session: to, message }, at);

  /** What a send answered, in the reference host's spelling. */
  const answered = (one: Answer): { action: string; messageId: string; revision: number; openLink: string; userAllowedMore?: string } =>
    JSON.parse(said(one)) as { action: string; messageId: string; revision: number; openLink: string; userAllowedMore?: string };

  /** A turn begun in a chat by a client watching it, which leaves it running. */
  const turning = async (client: Client, chat: string): Promise<void> => {
    await client.handle({ method: 'subscribe', params: { channel: chat } });
    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'first' } } },
    });
    await settle(8);
  };

  type Request = { id?: string; questions?: { id?: string; title?: string; message?: string; options?: { label?: string; recommended?: boolean }[] }[] };
  /** The questions this host put on a chat, in the order it put them. */
  const askedOn = (p: ReturnType<typeof peer>, chat: string): Request[] => p.notes
    .filter((note) => note.method === 'action')
    .map((note) => note.params as { channel: string; action: { type?: string; request?: Request } })
    .filter((one) => one.channel === chat && one.action.type === 'chat/inputRequested')
    .map((one) => one.action.request ?? {});

  /** Answer the question `id` with a choice. */
  const answering = async (client: Client, chat: string, id: string, label: string): Promise<void> => {
    await client.handle({
      method: 'dispatchAction',
      params: {
        channel: chat,
        action: {
          type: 'chat/inputCompleted',
          requestId: id,
          response: 'accept',
          answers: { limit: { state: 'submitted', value: { kind: 'selected', value: label } } },
        },
      },
    });
    await settle(8);
  };

  /** VS Code's refusal for a tree out of room, with the tree where VS Code names the session. */
  const outOfRoom = (action: string, max: number): RegExp => new RegExp(
    `^Refusing to ${action}: this session tree already used ${max} of ${max} allowed in the last 60 minutes\\.`
    + ' The limit applies to each session tree separately and frees up as older actions leave that window\\.'
    + ' Retry after \\d+ seconds, or turn off agent orchestration limits in settings\\.$',
  );

  /** VS Code's refusal for a tree whose person answered "Don't Allow". */
  const notAllowed = (action: string, max: number): RegExp => new RegExp(
    `^Refusing to ${action}: this session tree reached its limit of ${max} in 60 minutes`
    + ' and the user did not allow more\\. Do not retry unless the user asks you to\\.$',
  );

  /*
   * The default budget is a hundred messages, and the choice asks for once
   * more than the limit holds. Two calls at the same limit share the one
   * question, and both go ahead on the one answer: the allowance is added
   * once, not once per call.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L158-L196
   */
  it('asks once for two calls, and "Allow 100 More" lets both through', async () => {
    const { client, p } = await topped();
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    for (let i = 0; i < 100; i++) {
      expect(answered(await telling(from.at, to.held, `word ${i}`)).action, `word ${i}`).toMatch(/^(started|queued)$/);
    }
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const first = telling(from.at, to.held, 'one');
    const second = telling(from.at, to.held, 'two');
    await settle(8);

    const requests = askedOn(p, chat);
    expect(requests).toHaveLength(1);
    // VS Code's title and message, with the tree where VS Code names the session.
    expect(requests[0]?.questions?.[0]?.title).toBe('Message Limit Reached');
    expect(requests[0]?.questions?.[0]?.message).toBe('This session tree reached its limit of 100 messages sent to other chats in 60 minutes.\n\n'
      + "- **Allow 100 More**: you're asked again after 100 more messages.\n"
      + '- **Allow for This Session**: no message limit for this session tree until the agent host restarts.\n'
      + "- **Don't Allow**: this message isn't sent.\n\n"
      + 'To turn off agent orchestration limits for every session, set `chat.agentHost.agentOrchestrationLimits` to `off`.');
    expect(requests[0]?.questions?.[0]?.options).toMatchObject([
      { label: 'Allow 100 More', recommended: true },
      { label: 'Allow for This Session' },
      { label: "Don't Allow" },
    ]);

    await answering(client, chat, String(requests[0]?.id), 'Allow 100 More');
    const both = await Promise.all([first, second]);
    expect(answered(both[0]!).action).toMatch(/^(started|queued)$/);
    expect(answered(both[1]!).action).toMatch(/^(started|queued)$/);
    // The sentence the result carries is VS Code's, and both calls share it.
    expect(answered(both[0]!).userAllowedMore).toBe('This session tree reached its limit of 100 in 60 minutes, and the user allowed it to send more messages: another 100 before they are asked again.');
    expect(answered(both[1]!).userAllowedMore).toBe(answered(both[0]!).userAllowedMore);
    // One answer bought one limit's worth, not one per call.
    expect(askedOn(p, chat)).toHaveLength(1);
  });

  /*
   * "Allow for This Session" lifts the budget that asked until this host
   * restarts, which is what makes the next calls need no question at all.
   */
  it('lets 200 calls through with no question once the person allowed the session', async () => {
    const { client, p } = await topped({ orchestrationLimits: { messages: 2 } });
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    for (let i = 0; i < 2; i++) {
      expect(answered(await telling(from.at, to.held, `word ${i}`)).action, `word ${i}`).toMatch(/^(started|queued)$/);
    }
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const asking = telling(from.at, to.held, 'one');
    await settle(8);
    const requests = askedOn(p, chat);
    expect(requests).toHaveLength(1);
    await answering(client, chat, String(requests[0]?.id), 'Allow for This Session');
    const allowed = answered(await asking);
    expect(allowed.action).toMatch(/^(started|queued)$/);
    expect(allowed.userAllowedMore).toBe('This session tree reached its limit of 2 in 60 minutes, and the user allowed it to send more messages without a limit until the agent host restarts.');

    for (let i = 0; i < 200; i++) {
      expect(answered(await telling(from.at, to.held, `free ${i}`)).action, `free ${i}`).toMatch(/^(started|queued)$/);
    }
    expect(askedOn(p, chat)).toHaveLength(1);
  });

  /*
   * "Don't Allow" is a refusal every waiting call hears, and it says not to
   * retry: the next call would only ask the person again.
   */
  it('refuses on "Don\'t Allow" with the sentence that says not to retry', async () => {
    const { client, p } = await topped({ orchestrationLimits: { messages: 1 } });
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    expect(answered(await telling(from.at, to.held, 'word 0')).action).toMatch(/^(started|queued)$/);
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const asking = telling(from.at, to.held, 'one');
    await settle(8);
    const requests = askedOn(p, chat);
    expect(requests).toHaveLength(1);
    await answering(client, chat, String(requests[0]?.id), "Don't Allow");

    const refused = await asking;
    expect(said(refused)).toMatch(notAllowed('send more messages', 1));
    expect(refused.isError).toBe(true);
  });

  /*
   * With auto-reply or autopilot on, a prompt would wait for nobody, so the
   * call is refused as it was before there was a question to ask.
   */
  it('refuses with no question where auto-reply is on', async () => {
    const { client, p } = await topped({ orchestrationLimits: { messages: 1 } });
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    expect(answered(await telling(from.at, to.held, 'word 0')).action).toMatch(/^(started|queued)$/);
    await client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config: { autoReplyEnabled: true } } } });
    await settle(4);
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const refused = await telling(from.at, to.held, 'one');
    expect(said(refused)).toMatch(outOfRoom('send more messages', 1));
    expect(refused.isError).toBe(true);
    expect(askedOn(p, chat)).toHaveLength(0);
  });

  it('refuses with no question where autopilot is on', async () => {
    const { client, p } = await topped({ orchestrationLimits: { messages: 1 } });
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    expect(answered(await telling(from.at, to.held, 'word 0')).action).toMatch(/^(started|queued)$/);
    await client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } } } });
    await settle(4);
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const refused = await telling(from.at, to.held, 'one');
    expect(said(refused)).toMatch(outOfRoom('send more messages', 1));
    expect(refused.isError).toBe(true);
    expect(askedOn(p, chat)).toHaveLength(0);
  });

  /*
   * The question lives only while the turn it was asked in runs. When that
   * turn ends, every call waiting on it is refused rather than left waiting
   * for an answer nobody will give.
   */
  it('ends the question when the asking turn ends, and refuses the calls waiting on it', async () => {
    const { client, p } = await topped({ orchestrationLimits: { messages: 1 } });
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    expect(answered(await telling(from.at, to.held, 'word 0')).action).toMatch(/^(started|queued)$/);
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const first = telling(from.at, to.held, 'one');
    const second = telling(from.at, to.held, 'two');
    await settle(8);
    expect(askedOn(p, chat)).toHaveLength(1);

    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
    });
    await settle(8);

    for (const refused of await Promise.all([first, second])) {
      expect(said(refused)).toMatch(outOfRoom('send more messages', 1));
      expect(refused.isError).toBe(true);
    }
    expect(askedOn(p, chat)).toHaveLength(1);
  });

  /*
   * Turning the limits off lifts the budget, and every call waiting on a
   * question goes ahead as it would where the limits were never on.
   */
  it('lets the calls waiting go ahead when the limits are turned off', async () => {
    const { client, p } = await topped({ orchestrationLimits: { messages: 1 } });
    const from = await started(client, 'from');
    const to = await started(client, 'to');
    expect(answered(await telling(from.at, to.held, 'word 0')).action).toMatch(/^(started|queued)$/);
    const chat = await mintedChat(client, from.held);
    await turning(client, chat);

    const first = telling(from.at, to.held, 'one');
    const second = telling(from.at, to.held, 'two');
    await settle(8);
    expect(askedOn(p, chat)).toHaveLength(1);

    await client.handle({
      method: 'dispatchAction',
      params: { channel: ROOT, action: { type: 'root/configChanged', config: { agentOrchestrationLimits: 'off' } } },
    });
    await settle(8);

    for (const went of await Promise.all([first, second])) {
      expect(went.isError).toBeUndefined();
      expect(answered(went).action).toMatch(/^(started|queued)$/);
    }
  });
});
