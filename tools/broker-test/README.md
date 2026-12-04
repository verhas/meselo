# broker-test

Checks candidate public MQTT brokers for what `parlor` needs: secure WebSocket,
QoS 1 delivery, a 64 KiB binary payload, retained messages and the Last Will
on a dropped connection.

- In a browser: `npm run dev -w tools/broker-test`, or the deployed copy at
  `/meselo/broker-test/`. Run it from the networks your players use.
- From the command line: `npm run cli -w tools/broker-test [broker-id ...]`.

Candidates are listed in `src/brokers.ts`. Results go to
[../../docs/brokers.md](../../docs/brokers.md).
