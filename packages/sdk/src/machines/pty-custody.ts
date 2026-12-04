/** Private in-process capability of this fork's guarded Linux terminal launcher. */
export const PTY_CUSTODY = Symbol.for('@ahpd/pty-custody');

export interface PtyCustodyCapable {
  readonly [PTY_CUSTODY]?: true;
}

export interface PtyCustodyRequest {
  readonly [PTY_CUSTODY]?: {
    readonly inheritedFd: number;
    spawned(pid: number): void;
  };
}
