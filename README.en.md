<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="img/openredlab-blanco.png">
    <img src="img/openredlab.png" alt="OpenRedLab" width="320">
  </picture>
</p>

# OpenRedLab

**Build a network in your browser, run a ping, and see exactly where it breaks and why.**

> **The interface and the guides are in Spanish.** This page is the English summary. The packet walk-through, the diagnostics and the lab text are all in Spanish (Rioplatense).

<p align="center">
  <a href="https://fhleonardi.github.io/openredlab/"><img src="https://img.shields.io/badge/%E2%96%B6%20Try%20it%20online-fhleonardi.github.io%2Fopenredlab-1d9bd1?style=for-the-badge" alt="Try it online"></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/fhleonardi/openredlab" alt="MIT license"></a>
  <a href="https://github.com/fhleonardi/openredlab/releases/latest"><img src="https://img.shields.io/github/v/release/fhleonardi/openredlab?label=version" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/interface-Spanish-informational" alt="Interface in Spanish">
  <a href="README.md"><img src="https://img.shields.io/badge/README-Espa%C3%B1ol-lightgrey" alt="README en español"></a>
</p>

<p align="center">
  <img src="docs/img/ping-falla.gif" alt="The cable to the Internet is cut, PC-1 pings 8.8.8.8, the packet travels as far as R-Borde and the simulator reports the diagnosis: no physical connection (D02)" width="860">
</p>

OpenRedLab is a network simulator for learning IP addressing, subnetting and troubleshooting. You set addresses, masks, default gateways and routes, then ping: the simulator walks the packet step by step, and when it fails it tells you **which step broke, why, and what to check**. It was built for a networking course and is open source.

**Try it online:** https://fhleonardi.github.io/openredlab/

No install, no account, no dependencies: the whole app is a single HTML file ([`index.html`](index.html)). It also works offline: download it and open it with a double click. Your work is saved in the browser.

## How it compares

| | **OpenRedLab** | Cisco Packet Tracer | GNS3 |
|---|---|---|---|
| **Install** | None: open the page, or a single `index.html` that works offline | Desktop app; the installer is downloaded with a Cisco Networking Academy account | Desktop app; real devices usually add a VM and device images |
| **Cost** | Free, MIT license | Free, with a Networking Academy account | Free and open source (GPLv3); Cisco images need your own license |
| **Language** | Interface and guides in Spanish (this README also in English) | Several languages, Spanish among them | Interface and docs mostly in English |
| **Explains why it fails** | Yes: names the step that broke, why, and what to check | Simulation mode shows the packet layer by layer; working out the cause is up to you | No: you see what the real device answers (timeout, unreachable) |
| **How far it goes** | Addressing, subnets, VLANs, NAT, DNS, GPON; static routes only (no OSPF or BGP) | Dynamic routing and the Cisco CLI | Real device images: as far as the device goes |

Packet Tracer and GNS3 are the better choice for practicing the Cisco CLI or dynamic routing protocols. OpenRedLab is for understanding what happens to a packet and why it does not arrive.

## What you can do

- **Build the network** with PCs, servers, routers (generic or MikroTik-style port names), firewalls, switches, hubs, access points, cameras, IoT devices, GPON gear (OLT, splitter, ONT) and an Internet cloud, joined by copper, fiber or wireless links.
- **Ping step by step:** the AND between IP and mask, the default gateway, ARP, each router's routing table, and the reply coming back. Every step says which layer it happens on (OSI and TCP/IP).
- **See the packet move** across the canvas, frame by frame, with a marker where it is dropped. Pause, replay, change speed.
- **See encapsulation:** MAC addresses change at every router, the IP packet keeps its source and destination, and the TTL drops by one per hop.
- **Subnetting and VLSM:** a subnet calculator and challenges with requirements the simulator checks.
- **VLANs:** access and trunk ports (802.1Q), router-on-a-stick, and diagnostics that explain why two hosts cannot see each other.
- **NAT and port forwarding**, **DHCP** (the DORA exchange, message by message), and **DNS** with your own zone (A, CNAME, MX, NS, PTR) plus optional real-world name resolution.
- **TCP and UDP:** connect to HTTP, HTTPS, SSH, FTP or SMTP and see the socket, the three-way handshake and the close; if nothing listens on the port, the diagnosis says the network is fine and the service is not.
- **Wireshark-style capture:** a *Captura* tab lists what crosses a cable, with a per-layer detail view and display filters (`icmp`, `dns`, `tcp.port==80`, `ip.addr==…`).
- **Link quality (QoS):** latency, jitter and loss per cable, with ping statistics like the real tool.
- **Link speed:** each port advertises how fast it can go (copper technology from Fast Ethernet to 10 Gigabit, SFP or SFP+ fiber modules, Wi-Fi standards 802.11b to ax) and the cable runs at the slower of its two ends; a hub drags its whole collision domain down. The cable panel names the limiting end and the time to send a 1500-byte frame. Informational only: it does not change ping results.
- **Know which exercise is open:** a colored strip under the toolbar says whether the network is a lab (amber) or a VLSM challenge (violet), how many goals or sectors it has, and which button checks it.
- **GPON:** OLT, splitter and ONT with the optical power budget; when it falls short, the diagnosis says by how many dB.
- **Break things live:** cut a cable or power off a device, repeat the test, and read the new diagnosis.
- **Layer-2 loops and collisions** (CSMA/CD) are detected and explained.
- **For teachers:** labs and challenges you can import, and a teacher mode; see the guides below.

## Guides (in Spanish)

[Student quick start](docs/guia-rapida-alumno.md) · [Teacher guide](docs/guia-docente.md), on running it in class and building labs and challenges · [Building a network with an AI](docs/guia-ia.md).

## Run it locally

Open `index.html` in any modern browser. To rebuild it from the five source layers and run the tests you need Python 3 and Node 22 or newer; the commands are in the [Spanish README](README.md#cómo-está-hecho) and in [`herramientas/pruebas/LEEME.md`](herramientas/pruebas/LEEME.md).

## Limits

It is a learning tool, not an emulator: routes are entered by hand (no OSPF, BGP or RIP), there is no IPv6, no STP and no link aggregation. A layer-2 loop is reported and the extra cables are kept as backup.

## Reporting a problem

Open an [issue](https://github.com/fhleonardi/openredlab/issues) with the exported network (*Exportar*) and the steps to reproduce it. English is fine.

## Who makes it

OpenRedLab is developed by Francisco Leonardi with [Open Tecnología](https://opentecnologia.ar), an IT services company in Gualeguaychú, Entre Ríos, Argentina. It started in a networking course and is published for anyone to use.

## License

[MIT](LICENSE) © 2026 Francisco Leonardi. Some device icons are from [Tabler Icons](https://tabler.io/icons), also MIT: see [AVISOS.md](AVISOS.md).
