export { apply, name, title, UNREADABLE_REF, REPLACED_IN, RETIRED, retiredMethod, callerOf, machineOf, showDrift, DRIVER, DRIFT_EVERY_MS, type ServicesHost, type ServicesMethod, type ServicesChannelHandle, type Driver } from './plugin.js';
export {
  SCHEME, CHANNEL, SERVICE_SCHEME, READS_SCHEME, BACKUP, CHANGES, CHANGED, SUBJECT, GRANT_WORDS, OPERATIONS,
  servicesChannel, serviceProvider, servicesProvider, servicesState, refusalError, rpcError, logsOf,
  type ServiceOperation, type ServiceRow, type ServicesState, type ServicesChannel, type ServicesProvider, type ChannelContext, type OperationCaller, type Reader,
} from './channel.js';
export { compareDrift, checkDrift, driftFacts, acknowledge, readKnown, DRIFT_REF, type DriftAlert, type DriftFacts } from './drift.js';
export { watchAlerts, cutCommand, GAVE_UP_REF, CUT_COMMAND_REF } from './watch.js';
export { localServices, type LocalServices } from './local.js';
export { machineSwitches, MACHINE_KEY, REMOTE_COMMANDS_OFF, ROOM_ASKS_OFF, type MachineSwitches } from './switches.js';
export {
  listServices, putService, removeService, putDeploy, removeDeploy, controlService, serviceLogs, acknowledgeFiles, changesAt, CAPABILITIES, LOG_LINES_MAX,
  CHANGES_BYTES_MAX, ABSENT, isUnreadableLine, type UnreadableLine,
  type Machine, type ComposeMachine, type ComposeBackend, type Caller, type Answer, type Refusal, type RefusalCode, type Listing, type PutParams, type PutDeployParams, type RemoveDeployParams, type AcknowledgeParams,
  type Changes, type ChangesRange,
} from './compose.js';
export { unitText, putUnit, removeUnit, controlUnit, type SystemdMachine, type SystemdUserBackend, type UnitHost, type UnitRun } from './systemd.js';
export type { ServiceRecord, DeployOnlyRecord, ServicePatch, ServiceSource, ServiceMemory, SourceKind, SecretRef, Schedule, Restart, Dependency, Health, RestartPolicy, Condition } from './record.js';
export type { PcSocket } from './pc.js';
