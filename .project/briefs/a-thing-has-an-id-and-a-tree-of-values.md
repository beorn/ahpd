---
title: A thing has an id and a tree of values
created: 2026-12-01
replaces:
  - ideas/a-thing-has-an-id-and-a-tree-of-values.md
refs:
  - git://64721b13f - main when the facts were checked
  - git://a90172270 - the last commit that holds the idea this brief replaces
  - git://195dd26f8 - beorn/ahpd main, checked for a thing or a device tree
  - "[code://packages/sdk/src/types/plugin.ts#L1715-L1740](../../packages/sdk/src/types/plugin.ts#L1715-L1740) - `registerTunnelKind`, `registerList`, `registerKind` and `registerOperation`"
  - "[code://packages/sdk/src/types/lists.ts#L1-L11](../../packages/sdk/src/types/lists.ts#L1-L11) - a list kind keeps its own rows, and the host keeps none"
  - "[code://packages/sdk/src/types/lists.ts#L234-L241](../../packages/sdk/src/types/lists.ts#L234-L241) - `changed`, how a kind says one row changed"
  - "[code://packages/sdk/src/kinds/operations.ts#L214](../../packages/sdk/src/kinds/operations.ts#L214) - `x-ahpd/invokeOperation`, which runs a kind's operations"
  - "[code://packages/computer/src/catalogue.ts#L7-L17](../../packages/computer/src/catalogue.ts#L7-L17) - a computer's record is `{ state, status }`, and `status` has no fixed shape"
  - "[briefs/a-list-and-its-kinds.md](a-list-and-its-kinds.md) - the list, which a thing is not"
  - https://docs.genieacs.com/en/latest/api-reference.html - GenieACS, an ACS for TR-069 devices: paths, tasks, and tasks queued to the next inform, read 2026-12-01
  - https://docs.genieacs.com/en/latest/provisions.html - GenieACS `declare`: the attributes of a parameter and a refresh by age, read 2026-12-01
  - https://learn.microsoft.com/en-us/azure/iot-hub/iot-hub-devguide-device-twins - Azure IoT Hub device twins, desired and reported properties, page of 2026-11-24
  - https://docs.aws.amazon.com/iot/latest/developerguide/device-shadow-document.html - AWS IoT device shadows, desired, reported and delta, read 2026-12-01
---

# A thing has an id and a tree of values

The goal: a plugin registers things, such as devices an ACS manages or IoT devices.
The host keeps what each thing says about itself.
Softov, 2026-11-25: "registerThing is suppose to be something else. Like a device on ACS, or a ioT thing. Or just something that has a ID and a tree key value with some information."
A thing is one device or object with an id.
A tree of keys and values says what it is and how it is now.

A client and an agent read the tree, see its changes, and set its writable values.
They need no code for the kind of thing.
A device is often not reachable.
So the host answers from the last values the device reported, and a write waits until the device takes it.

## What others do

| | GenieACS (TR-069) | Azure IoT Hub device twin | AWS IoT device shadow |
| --- | --- | --- | --- |
| Address of a value | A path, such as `InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID`. A number segment is an object instance. | A key in a JSON tree, at most 10 levels deep. A key has no `.` or `$`. | A key in a JSON tree. |
| What a value carries | `value` as `[value, type]`, `writable`, `object`, and the time of the last refresh from the device | The value, and `$lastUpdated` on every level in `$metadata` | The value, and a `timestamp` per value in `metadata` |
| A write | A `setParameterValues` task, with several values at once | A partial update of `desired` | An update of `desired` |
| A device that is not reachable | "Otherwise, the tasks will be queued and be processed at the next inform." | The device reads the full `desired` document when it connects again. | The device reads `delta`, the fields of `desired` that differ from `reported`. |
| A write that worked | A later read of the parameter | The device writes the value, or an error, in `reported` | The device writes `reported`, and the field leaves `delta` |
| A read | The cached value, or a fetch from the device when the cached one is older than the caller asks | The twin by id | The shadow by name |
| Other verbs | Tasks: `refreshObject`, `addObject`, `deleteObject`, `reboot`, `factoryReset`, `download` | Direct methods, and jobs over many twins | Not on the page read |

The three share one shape.
The service keeps the last reported tree, a write is a wanted value, and the device applies it when it can.
This brief follows that shape.
It takes the path and the per-value attributes from GenieACS, and the wanted value beside the reported one from the twin and the shadow.

## What ahpd has today

- No call registers a thing. `registerThing` is named only in ideas and briefs.
- `registerList` and `registerKind` register a list and its kinds of rows ([`code://packages/sdk/src/types/plugin.ts`](../../packages/sdk/src/types/plugin.ts#L1715-L1740)).
- A list kind keeps its own rows, and the host keeps none ([`code://packages/sdk/src/types/lists.ts`](../../packages/sdk/src/types/lists.ts#L1-L11)).
- A kind says a row changed with `changed(instance, id)`, and the host reads the whole row again ([`code://packages/sdk/src/types/lists.ts`](../../packages/sdk/src/types/lists.ts#L234-L241)).
- The host keeps the records of a tunnel kind, as [a-todo-app-is-the-first-agent-app.md](a-todo-app-is-the-first-agent-app.md) says in its facts.
- A kind's own verbs run through `x-ahpd/invokeOperation` ([`code://packages/sdk/src/kinds/operations.ts`](../../packages/sdk/src/kinds/operations.ts#L214)).
- A computer's record is `{ state, status }`, and `status` is a tree with no fixed shape ([`code://packages/computer/src/catalogue.ts`](../../packages/computer/src/catalogue.ts#L7-L17)).
- Lists step 1 is built: no instances and no paging. A thing's instances follow lists step 2, as [a-list-and-its-kinds.md](a-list-and-its-kinds.md) defines them.

## Who writes

- **No open pull request of `ahpio/ahpd`** changes `packages/sdk/src/types/plugin.ts` or `packages/sdk/src/types/lists.ts`.
- **beorn's fork** has no thing and no device tree at `195dd26f8`.
- **Lists step 2** adds instances to lists. A thing takes the same `instances` rule, so the two must agree on it.
- **Computers** keep their `{ state, status }` record. This brief does not move them to things.

## The change

### `registerThing`

```ts
const routers = host.registerThing({
  scheme: 'cpe',
  channel: 'x-ahpd-routers',
  title: 'Router',
  description: 'A router an ACS manages.',
  icon: 'router',
  instances: true,
  model,
  summary: ['DeviceInfo.ModelName', 'DeviceInfo.SoftwareVersion'],
  operations,
  read: (instance, id, path) => ...,
  apply: (instance, id, values) => ...,
  invoke: (operation, thing, report, input) => ...,
});
routers.reported('acs-1', '48575443', { 'WiFi.Radio.1.Channel': 6 });
```

| Part | What it is |
| --- | --- |
| `scheme` | The scheme of one thing, and the subject of its grants. |
| `channel` | The channel that lists the things of this scheme, with their `summary` values. |
| `title`, `description`, `icon` | What a client shows for the scheme. |
| `instances` | Whether a thing's URI carries an instance, as in a list. With it, a thing is `<scheme>://<instance>/<id>`. An instance is where the things come from, such as one ACS. |
| `model` | Optional. The `type` and `writable` of each path, as a data model gives them. A path with no entry takes them from what the device reports. |
| `summary` | The paths a client shows for each thing in the channel's list. |
| `operations`, `invoke` | The thing's own verbs, such as reboot, firmware download, factory reset, or adding an object instance. They run through `x-ahpd/invokeOperation`. |
| `read` | Asks the device for the values under a path, now. The plugin answers with `reported`. |
| `apply` | Sends wanted values to the device. |

### The tree

- A value is addressed by a path: segments split by `.`, as GenieACS writes them. A number segment is an object instance.
- The paths are the device's own. The host does not add or remove a root such as `Device.`.
- One value carries `value`, `type`, `writable` and `at`, the time the device last reported it.
- A value that waits for a write also carries `wanted`, `wantedAt`, and `error` when the device refused it.
- The wire holds the tree as a flat map from path to value. A client draws the tree from the paths.

### What the host does

- It keeps the last reported tree of each thing, so a reader sees a thing that is not reachable, with the age of each value.
- It makes a thing at its first `reported`. The handle's `removed(instance, id)` forgets it.
- It serves one thing at its URI, read with `resourceRead`. A `path` parameter answers only the values under that path.
- A reader may give a maximum age. When a kept value under the path is older, the host calls `read` first, as GenieACS `declare` does.
- A subscriber to a thing's URI gets only the paths that changed. A subscriber may name a path, and then gets only the changes under it.
- It serves `set`, with a map from path to value, through `x-ahpd/invokeOperation`. It refuses a path that the model or the device says is not writable.
- On `set`, it records each value as `wanted` and calls `apply` at once. The plugin queues the write when the device is not reachable, as GenieACS queues a task to the next inform.
- A `wanted` value clears when a `reported` value is equal to it. The handle's `failed(instance, id, path, message)` sets its `error`.
- A `null` value in `reported` removes that path and every path under it.
- The grants are `<scheme>:get` for a read and `<scheme>:set` for `set` and the thing's operations. An operation may name its own grant.

### A thing and a list

| | List (`registerList`) | Thing (`registerThing`) |
| --- | --- | --- |
| Shape | Many rows, one flat schema | One object, a deep tree of paths |
| Who keeps the data | The kind's plugin. The host keeps none. | The host keeps the last reported tree. |
| A change | The host reads the whole row again | Only the values at the paths that changed |
| A write | An operation with a form | Wanted values at paths, applied when the device takes them |

## What Softov chose

Softov, 2026-12-01, answered "ok" to the shape in *The change*, as proposed in chat. A plan asks each point again before it builds it.

| Point | Proposed | Not taken |
| --- | --- | --- |
| Who keeps the tree | The host | The plugin, as a list kind keeps its rows: no reader sees a device that is not reachable. |
| A write | A wanted value beside the reported one | A call to the device that fails when the device is not reachable. |
| The list of things | The thing's own `channel`, from `summary` | A `registerList` whose rows link to things: filters and paging come with it, and a thing depends on a list. |

## Open points

- TR-181, the Broadband Forum data model for TR-069 devices, is not read for this brief. It decides what `model` holds for a router.
