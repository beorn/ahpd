import type { Bag } from '@ahpd/sdk';
import { bag, str } from './common.js';

/**
 * What a person's hook did, as VS Code's window draws it.
 *
 * The window reads a system notification whose `_meta.kind` is `hook`, its
 * `_meta.severity`, and the hook's own record: the event as Claude names it,
 * one of the three outcomes, and the reason or the error. The content is plain
 * text, so a client that reads no `_meta` still shows the whole notice.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSystemNotificationMeta.ts#L40-L121
 */
type Severity = 'warning' | 'error';

const notice = (content: string, severity: Severity, hook: Bag): Bag => ({
  kind: 'systemNotification',
  content,
  _meta: { kind: 'hook', severity, hook },
});

/** The `systemMessage` a hook wrote as JSON on its stdout, if it wrote one. */
const systemMessageOf = (message: Bag): string | undefined => {
  for (const raw of [str(message.stdout), str(message.output)]) {
    if (raw === undefined || raw.trim() === '') continue;
    try {
      const said = bag(JSON.parse(raw)).systemMessage;
      if (typeof said === 'string' && said !== '') return said;
    } catch {
      // Not a JSON answer: the hook said something else, or nothing.
    }
  }
  return undefined;
};

/** A warning a hook's response promised, waiting for the line that shows it. */
interface PendingWarning {
  event: string;
  message: string;
}

/**
 * The notices the person's hooks make.
 *
 * `hook_response` says a hook failed, and carries the `systemMessage` a Stop
 * hook warned with. `informational` is where the CLI shows that warning, and
 * where it says a prompt was blocked. The response of ahpd's own callback hook
 * ends in `:Callback`, and is never one of these notices. The CLI reports those
 * on the same events, and Softov asked that they stay out of the chat.
 */
export function createHookNotices() {
  const warnings: PendingWarning[] = [];

  return {
    /** The notice one `hook_response` makes, and the warning it promises. */
    response(message: Bag): Bag | undefined {
      const name = str(message.hook_name) ?? '';
      if (name.endsWith(':Callback')) return undefined;
      const event = str(message.hook_event) ?? (name === '' ? 'hook' : name);
      if (str(message.outcome) === 'error') {
        const error = (str(message.stderr) ?? '').trim()
          || (str(message.output) ?? '').trim()
          || 'the hook failed';
        return notice(`The ${event} hook failed: ${error}`, 'warning', {
          type: event,
          outcome: 'failed',
          message: error,
        });
      }
      const said = systemMessageOf(message);
      if (said !== undefined) warnings.push({ event, message: said });
      return undefined;
    },

    /** The notice one `informational` makes: a blocked prompt, or a hook's warning. */
    informational(message: Bag): Bag | undefined {
      const blocked = bag(message.prompt_submit_outcome);
      if (str(blocked.kind) === 'blocked_by_hook') {
        // VS Code's words, with no event named: the prompt never reached the
        // model, so it is an error.
        // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotHookNotices.ts#L42-L58
        const reason = (str(blocked.reason) ?? '').trim();
        return notice(reason === '' ? 'A hook blocked this prompt.' : `A hook blocked this prompt: ${reason}`, 'error', {
          outcome: 'blocked',
          ...(reason === '' ? {} : { message: reason }),
        });
      }
      const content = str(message.content) ?? '';
      const at = warnings.findIndex((one) => content === one.message || content.endsWith(one.message));
      const warning = warnings[at];
      if (warning === undefined) return undefined;
      warnings.splice(at, 1);
      return notice(`Warning from the ${warning.event} hook: ${warning.message}`, 'warning', {
        type: warning.event,
        outcome: 'warned',
        message: warning.message,
      });
    },
  };
}
