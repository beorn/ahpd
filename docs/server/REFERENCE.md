<script setup>
import CliReference from './CliReference.vue';
</script>

# Reference

The tables on this page are generated from the code when the site is built, and each one is in alphabetical order.

## Commands

<CliReference section="commands" />

## Daemon options

<CliReference section="daemon" />

## Global options

<CliReference section="globals" />

## Root config keys

A window sets the host's root config keys, which are not daemon options and are not in the tables above. One is `clientForwarding`, off by default. Start the host with `--client-forwarding` to have it on from the start, without writing it to the root config file; a window that changes it afterwards wins. A dev container's host is started with that flag while the outer host has the key on. While it is on, the host of a relayed dev container forwards the window's Git configuration, its Git credentials and its SSH and GPG agents into the container. While it is off, no credential reaches a machine.
