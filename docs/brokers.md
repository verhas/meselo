# Public broker survey

Measured with `tools/broker-test`, command line runner, from one home network
(Swisscom, Switzerland), 2026-12-04, three runs. Results were the same in every run.

| Broker | wss URL | Connect | Round trip | 64 KiB | Retained | Last Will | Verdict |
|---|---|---|---|---|---|---|---|
| HiveMQ public | `wss://broker.hivemq.com:8884/mqtt` | ok, 170–225 ms (once 7.5 s) | ~25 ms | ok | ok | ok, ~20 ms | **use** |
| Mosquitto test | `wss://test.mosquitto.org:8081/mqtt` | ok, ~140 ms | ~30 ms | ok | ok | ok, ~35 ms | **use** |
| EMQX public | `wss://broker.emqx.io:8084/mqtt` | ok, ~400 ms | ~40 ms | ok | **fails** | ok | usable only without retained state |
| shiftr.io public | `wss://public.cloud.shiftr.io` | ok | ~35 ms | **closes the connection** | – | ok | no: payload limit below 64 KiB |
| Eclipse projects | `wss://mqtt.eclipseprojects.io:443/mqtt` | **no CONNACK** | – | – | – | – | no |

## Browser runs

| Date | Device, network | HiveMQ | Mosquitto | EMQX | shiftr.io | Eclipse |
|---|---|---|---|---|---|---|
| 2026-12-04 | iPad, Chrome (WebKit), home Wi-Fi | all ok; connect **7.8 s** | all ok; connect 1.2 s, Will **5.3 s** | retained fails | 64 KiB fails | no CONNACK |
| 2026-12-04 | same, second run | all ok; connect **7.6 s** | all ok; connect 165 ms, Will **5.3 s** | retained fails | 64 KiB fails | no CONNACK |
| 2026-12-04 | iPhone, Chrome (WebKit), Swisscom mobile | all ok; connect 217 ms | all ok; connect 190 ms, Will **5.4 s** | retained fails | 64 KiB fails | no CONNACK |

### Why HiveMQ connects slowly

`broker.hivemq.com` publishes IPv6 addresses (AAAA records), but port 8884 does
not answer on any of them; IPv4 works in ~50 ms including TLS. A browser on a
network with IPv6 tries IPv6 first and falls back to IPv4 only after a delay,
hence the ~7.5 s. Every player on an IPv6 network would wait that long on
every connect. Mosquitto's IPv6 address works. On Swisscom mobile data, which
does not route IPv6, HiveMQ connected in 217 ms: confirms that the delay hits
only networks with IPv6.

Mosquitto's Last Will takes ~5.3 s from Chrome on iPad and iPhone (both
networks) against ~35 ms from Node. On iOS and iPadOS every browser, Chrome
included, runs on Apple's WebKit engine, which seems to close the socket late.
Acceptable.

## Conclusions

- Built-in list, in order: `mosquitto`, `hivemq`, then `emqx`. HiveMQ is
  second because of its IPv6 problem; it is fine on IPv4-only networks. The
  protocol works without retained messages (the host answers `hello`), so EMQX
  is an acceptable last resort.
- Mosquitto calls itself a test server with no guarantees, which is why the
  list matters.
- Last Will arrives within tens of milliseconds when a socket closes, so a
  closed tab is noticed almost at once. A silently lost network is noticed
  only by keepalive, about 20 s.
- Still worth doing: a run from another provider's network, and from a
  browser that is not WebKit: Chrome or Firefox on a desktop or Android.
