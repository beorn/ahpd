/**
 * The client's own file a child of a synced plugin came from, in the `_meta`
 * key VS Code's agent host publishes it under and its window reads it from.
 *
 * Vendored from VS Code's `agentCustomizationMeta.ts`. The adaptation is this
 * package's: a child is a bag this host read off the plugin's copy, and the
 * source URI is the same path under the URI the client announced the plugin at,
 * so a client that opens the child opens the file it wrote.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L95-L106
 */

const sourceUriKey = 'vscode.sourceUri';

/**
 * Records the client's own file in an open `_meta` bag, preserving every other
 * entry. A host that did not copy the plugin for a client publishes no source
 * URI and does not call this.
 */
export function withCustomizationSourceUri(meta: Record<string, unknown> | undefined, uri: string): Record<string, unknown> {
  return { ...(meta ?? {}), [sourceUriKey]: uri };
}
