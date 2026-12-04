# 0002 Public MQTT broker as relay, behind a transport interface

Status: accepted (2026-12-04)

IRC was considered first. Browsers cannot open raw TCP, few IRC networks offer
WebSocket access to arbitrary sites, flood limits are tight, and public networks
discourage automated traffic.

MQTT over WebSocket is browser-native, topic-based, needs no authentication on
public brokers and is meant for machine messages. Public brokers have no uptime
guarantee, so the transport is an interface and the broker URL is configurable.
WebRTC peer-to-peer remains a fallback option.

Amended 2026-12-04: WebSocket only (`wss://` on port 443), no HTTP fallback;
secure WebSocket on 443 passes nearly all networks. Resilience comes from a
built-in list of brokers instead: the room link names the broker, and a new
room uses the first reachable one.
