import { getAutoApproval } from './permissions.js';
import type { ToolApproval } from './permissions.js';
import type { Bag } from '../types/common.js';
import type { HostContext } from './context.js';
import type { Session } from '../types/session.js';

/** What a waiting question keeps, so a later check can read it again. */
export interface PendingQuestion {
  toolCallId: string;
  session: string;
  chat: string;
  /** The approval the question was shaped with. */
  asked: ToolApproval;
  /** The ready action the question was said as, for the approval to be said the same way. */
  ready: Bag;
  /** Whether a check may answer it: no for a managed ask, one that needs a person, or a client tool's. */
  answerable: boolean;
  /** The backend that asked, which the approval is handed to. */
  confirm: Session['confirm'];
  /** The approval re-read against the rules and Allow All as they stand now. */
  refresh: () => ToolApproval;
}

export interface PendingCheck {
  /** Keep a question that waits, under its tool call id. */
  keep(question: PendingQuestion): void;
  /** Drop a question once it is answered. */
  drop(toolCallId: string): void;
  /** Drop every question of a turn that ended. */
  dropTurn(chat: string, turnId: string): void;
  /** Run one check over the waiting questions; a newer run stops one in flight. */
  run(): void;
}

/**
 * The check that answers a waiting question once a grant, Allow All or a
 * config change makes it allowed: each question of this host, one at a time,
 * its kept approval read against the rules now, and the allowed ones approved
 * as policy approves a new question.
 */
export const createPendingCheck = (ctx: HostContext): PendingCheck => {
  const waiting = new Map<string, PendingQuestion>();
  let check = 0;

  /** Whether the question still waits in the chat's held state. */
  const waitingStill = (question: PendingQuestion): boolean => {
    const turn = ctx.stateOf(question.chat)?.activeTurn as Bag | undefined;
    const call = (Array.isArray(turn?.responseParts) ? turn.responseParts as Bag[] : [])
      .map((part) => (part as Bag).toolCall as Bag | undefined)
      .find((one) => one !== undefined && one.toolCallId === question.toolCallId);
    return call?.status === 'pending-confirmation';
  };

  const approve = (question: PendingQuestion): void => {
    const { toolCallId, chat, ready } = question;
    waiting.delete(toolCallId);
    // Said on the chat as the host says a question a rule answered, and then
    // handed to the backend with who decided.
    ctx.dispatch(chat, {
      type: 'chat/toolCallReady',
      turnId: ready.turnId,
      toolCallId,
      ...(ready.contributor === undefined ? {} : { contributor: ready.contributor }),
      ...(ready.intention === undefined ? {} : { intention: ready.intention }),
      invocationMessage: ready.invocationMessage,
      ...(ready.toolInput === undefined ? {} : { toolInput: ready.toolInput }),
      confirmed: 'not-needed',
      ...(ready._meta === undefined ? {} : { _meta: ready._meta }),
    });
    question.confirm(toolCallId, true, undefined, 'host_policy');
  };

  const step = (mine: number): void => {
    if (mine !== check) return;
    for (const question of [...waiting.values()]) {
      if (mine !== check) return;
      if (!question.answerable) continue;
      if (!waitingStill(question)) {
        waiting.delete(question.toolCallId);
        continue;
      }
      if (getAutoApproval(question.refresh()) === undefined) continue;
      approve(question);
    }
  };

  return {
    keep: (question) => { waiting.set(question.toolCallId, question); },
    drop: (toolCallId) => { waiting.delete(toolCallId); },
    dropTurn: (chat, turnId) => {
      for (const [id, question] of waiting) {
        if (question.chat === chat && question.ready.turnId === turnId) waiting.delete(id);
      }
    },
    run: () => {
      check += 1;
      const mine = check;
      queueMicrotask(() => step(mine));
    },
  };
};
