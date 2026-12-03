import { expect, it } from 'vitest';
import { agentMetaOf } from '../src/vscode/agentcustomizationmeta.js';

/*
 * What a custom agent's frontmatter says, in the `_meta` keys VS Code's agent
 * host publishes and its window reads.
 *
 * The fields are the ones a frontmatter reader hands over: flat keys, a list
 * for the models, and the two fields of a `vscode:` map. What is checked here
 * is the answer an agent leaf or a plugin agent's part is spread from.
 */

it('gives the one model as the agent model, and no model list', () => {
  expect(agentMetaOf({ model: 'a' })).toEqual({ model: 'a' });
});

it('gives the first model and the whole list where there are two', () => {
  expect(agentMetaOf({ model: ['a', 'b'] })).toEqual({ model: 'a', _meta: { 'vscode.models': ['a', 'b'] } });
});

it('reads a one-item model list as one model with no list of its own', () => {
  expect(agentMetaOf({ model: ['a'] })).toEqual({ model: 'a' });
});

it('fills the reasoning effort from a named effort level', () => {
  expect(agentMetaOf({ effort: 'high' })).toEqual({ _meta: { 'vscode.reasoningEffort': 'high' } });
});

it('lets reasoning-effort win where both effort keys are written', () => {
  expect(agentMetaOf({ 'reasoning-effort': 'low', effort: 'high' })).toEqual({ _meta: { 'vscode.reasoningEffort': 'low' } });
});

it('drops an integer effort, which is no string preference', () => {
  expect(agentMetaOf({ effort: 3 })).toEqual({});
});

it('keeps a policy only where it is preferred or required', () => {
  expect(agentMetaOf({ 'model-policy': 'required' })).toEqual({ _meta: { 'vscode.modelPolicy': 'required' } });
  expect(agentMetaOf({ 'model-policy': 'sometimes' })).toEqual({});
});

it('reads the argument hint and the two fields of the vscode block', () => {
  expect(agentMetaOf({
    'argument-hint': 'Describe the change',
    vscode: {
      'welcome-message': 'What should I do?',
      'assisted-approval-instructions': 'Allow reads only.',
    },
  })).toEqual({
    _meta: {
      'vscode.argumentHint': 'Describe the change',
      'vscode.welcomeMessage': 'What should I do?',
      'vscode.assistedApprovalInstructions': 'Allow reads only.',
    },
  });
});

it('ignores a nested field under vscode that it does not read', () => {
  expect(agentMetaOf({ vscode: { 'chat-mode': 'ask' } })).toEqual({});
});

it('answers nothing for an agent that says nothing about itself', () => {
  expect(agentMetaOf({})).toEqual({});
});
