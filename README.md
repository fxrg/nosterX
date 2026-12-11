<div align="center">

# 𝕏 NostrX
### A zero-backend Nostr client with a transparent, tunable feed algorithm

<br>

![JavaScript](https://img.shields.io/badge/JavaScript-ES_Modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Installable-5A0FC8?style=for-the-badge&logo=pwa&logoColor=white)
![Backend](https://img.shields.io/badge/Backend-None-22c55e?style=for-the-badge)

<br>

> An X/Twitter-style client for the [Nostr](https://nostr.com) protocol that runs
> entirely in your browser — no server, no framework, no build step.
> You control the algorithm, not the other way around.

</div>

---

## ✨ Why NostrX?

Most social feeds are black boxes. NostrX takes the opposite approach:

- 🔍 **Transparent "For You" algorithm** — every post is scored by topic weights *you* can see and edit (e.g. `AI +30`, `Rust +20`, `Politics −50`). Like or dismiss a post and the weights adapt.
- 🚫 **Anti-spam by design** — muted-word filtering, duplicate-URL detection, and score penalties keep crypto/airdrop spam out of your feed.
- 🏠 **Zero backend** — the whole app is static HTML/CSS/JS. It talks directly to Nostr relays over WebSockets from your browser. Nothing to host, nothing tracking you.
- 📱 **Installable PWA** — add it to your home screen; a service worker keeps the shell available offline.

---

## 🚀 Features

| Area | What you get |
|------|--------------|
| 📰 **Feeds** | For You (algorithmic), Following, Videos, and GitHub Projects views |
| 🔎 **Search** | Hybrid search powered by NIP-50 search relays |
| 👥 **Follow Packs** | Curated starter packs (Nostr/Rust builders, AI, open source…) to bootstrap your graph |
| 🏘️ **Communities** | NIP-72 moderated communities |
| 🤖 **Automation Hub** | Rule-based automations (auto-bookmark high-signal tech posts, auto-mute spam domains…) plus scheduled posts |
| 🔖 **Bookmarks** | Local bookmarks, no account required |
| 📡 **Relay control** | Add/remove relays, live connection status; sensible defaults out of the box |
| 🔐 **Flexible sign-in** | Guest (read-only), NIP-07 browser extension (Alby, nos2x), local keypair generation, or nsec import |

### Default relays

```
Main:    relay.primal.net · nos.lol · relay.snort.social · offchain.pub
Search:  search.nos.today        (NIP-50)
Profile: purplepag.es · relay.primal.net · nos.lol
```

---

## 🧠 The algorithm, in the open

The ranking engine (`js/algorithm.js`) is deliberately simple and inspectable:

1. **Topic weights** — each post is matched against your weighted topics; positive weights boost, negative weights bury.
2. **Muted words** — posts containing muted terms (crypto spam, airdrops, `lnbc` invoices…) are filtered before scoring.
3. **Signal bonuses** — code blocks, GitHub links, and media raise a post's score; repeated identical URLs across accounts trigger spam penalties.
4. **Feedback loop** — reacting to or dismissing a post nudges the related topic weights (±15), persisted locally so your feed learns your taste.
5. **Your rules** — edit weights and muted words anytime in the Algorithm view, or reset to defaults.

No engagement bait, no hidden boosts — if a post is in your feed, you can find out why.

---

## 🛠️ Tech stack

```
HTML5 · CSS3 · Vanilla JavaScript (ES Modules) · nostr-tools (via esm.sh CDN)
WebSockets · Service Worker · Web App Manifest · localStorage
```

No framework, no bundler, no `node_modules` — clone it and it runs.

### Project structure

```
nosterX/
├── index.html        ← App shell and all views
├── styles.css        ← Dark, X-style UI (responsive, mobile drawer)
├── manifest.json     ← PWA manifest
├── sw.js             ← Service worker (offline shell)
└── js/
    ├── nostr.js      ← Protocol layer: relays, auth (NIP-07/nsec), publishing
    ├── algorithm.js  ← Transparent ranking + anti-spam engine
    ├── automation.js ← Automation rules + scheduled posts
    └── ui.js         ← Rendering and interaction
```

### NIPs implemented / used

`NIP-05` identities · `NIP-07` browser-extension signing · `NIP-09` deletion ·
`NIP-10` threading · `NIP-39` external identities · `NIP-50` search ·
`NIP-51` lists · `NIP-71` video · `NIP-72` communities · `NIP-89` app handlers ·
`NIP-92`/`NIP-94` media metadata · `NIP-96` file storage

---

## ▶️ Run it locally

Because it uses ES modules, serve it over HTTP (opening `index.html` as a file won't work):

```bash
git clone https://github.com/fxrg/nosterX.git
cd nosterX

# pick any static server:
python -m http.server 8000
# or: npx serve .
```

Then open <http://localhost:8000> — browse as a guest, or sign in with a
NIP-07 extension to post, react, and follow.

Deploying is just as simple: drop the folder on any static host
(GitHub Pages, Netlify, Cloudflare Pages, your own nginx).

---

## 🔐 Security notes

- **Prefer a NIP-07 extension** (Alby, nos2x) — your private key never touches the page.
- If you import or generate an `nsec` in the app, it is stored in your browser's `localStorage` so you stay signed in. That means anyone with access to your browser profile can extract it. Use a throwaway key for testing, and log out on shared machines.
- Relay traffic goes directly from your browser to the relays you choose; there is no NostrX server in between.

---

## 🗺️ Roadmap

- [ ] NIP-46 remote signing (bunker) so keys never enter the browser
- [ ] Encrypted DMs (NIP-17)
- [ ] Zaps (NIP-57) with WebLN
- [ ] Relay list management (NIP-65) with outbox model
- [ ] Arabic / RTL interface

---

## 🤝 Contributing

Issues and pull requests are welcome. Keep it dependency-light:
vanilla JS, ES modules, no build step.

```
Fork → Branch → Commit → Pull Request
```

---

<div align="center">

Built by **[fxrg](https://github.com/fxrg)** — your feed, your algorithm.

</div>
