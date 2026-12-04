# Public broker survey

Measured with `tools/broker-test`, command line runner, from one home network
in Hungary, 2026-12-04, three runs. Results were the same in every run.

| Broker | wss URL | Connect | Round trip | 64 KiB | Retained | Last Will | Verdict |
|---|---|---|---|---|---|---|---|
| HiveMQ public | `wss://broker.hivemq.com:8884/mqtt` | ok, 170–225 ms (once 7.5 s) | ~25 ms | ok | ok | ok, ~20 ms | **use** |
| Mosquitto test | `wss://test.mosquitto.org:8081/mqtt` | ok, ~140 ms | ~30 ms | ok | ok | ok, ~35 ms | **use** |
| EMQX public | `wss://broker.emqx.io:8084/mqtt` | ok, ~400 ms | ~40 ms | ok | **fails** | ok | usable only without retained state |
| shiftr.io public | `wss://public.cloud.shiftr.io` | ok | ~35 ms | **closes the connection** | – | ok | no: payload limit below 64 KiB |
| Eclipse projects | `wss://mqtt.eclipseprojects.io:443/mqtt` | **no CONNACK** | – | – | – | – | no |

## Conclusions

- Built-in list, in order: `hivemq`, `mosquitto`, then `emqx`. The protocol
  works without retained messages (the host answers `hello`), so EMQX is an
  acceptable last resort.
- Last Will arrives within tens of milliseconds when a socket closes, so a
  closed tab is noticed almost at once. A silently lost network is noticed
  only by keepalive, about 20 s.
- Still to do: run the browser page from other networks (mobile, office) and
  browsers before relying on the list.
