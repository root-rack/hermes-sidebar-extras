# hermes-sidebar-extras

A plugin for Hermes Desktop that adds prompt cache state, context size and cost to the sidebar.

![Sidebar sessions with cache, context and cost readings](docs/screenshot.png)

Tested with Hermes Desktop v1.1.1.

## What it does

- A line above each session title: prompt cache state (live or cold), cache time left, cache hit rate, context size and cost so far.
- A yellow or red left edge bar on a session that trips an alert (cache time, hit rate, context size, cost, cold cache), with that reading in the same colour.
- An Archive button beside the menu when you hover a session with a mouse. On an archived chat it is labelled Unarchive and restores it. Drafts and chats with a messaging badge have none. Archive is hidden while the session is working or waiting for input.
- Projects with sessions sort first, and their session counts are blue.
- Optionally, quieter empty projects: no count, chevron or "+ New chat" row, and no expanding. This is off by default.

Archived chats get no line and no edge bar.

Each feature can be switched on or off on the plugin's settings page, where alert limits can also be changed. The alerts for hit rate and cost start off.

A reading appears only when Hermes reports it. Cost can read slightly low because background calls, such as compression and titles, are not included. With `compression.in_place: false`, a compressed session shows only the cost up to its first compression.

## Requirements

- Hermes 1.1.1 or later.
- A [Nerd Font](https://www.nerdfonts.com/) installed on the computer that runs the app, for the icons: JetBrainsMono Nerd Font or Symbols Nerd Font.

## Install

Run this on the computer that runs Hermes Desktop:

    hermes plugins install root-rack/hermes-sidebar-extras --enable

Then, in the app, open **Capabilities → Plugins**, choose **Reload local plugins** from its menu (or restart the app) and switch **hermes-sidebar-extras** on. The part that draws the sidebar starts off, even with `--enable`.

If the app is connected to a backend on another computer, installing the plugin on that computer does not add it to your app.

If you copied `plugin.js` into `~/.hermes/desktop-plugins/hermes-sidebar-extras/` by hand before, delete that folder first. Otherwise the app keeps your copy.

### Update

    hermes plugins update hermes-sidebar-extras

Then reload local plugins or restart the app.

### Uninstall

    hermes plugins remove hermes-sidebar-extras

Then reload local plugins or restart the app.

## Before you install

- **Archive button.** Hermes has no plugin call for archiving, so the button sends a synthetic Alt+Shift+click to the app's session row, which archives the chat, or restores an archived one.
- **Internal class names.** The plugin finds rows by the app's internal class names and attributes. An app update that changes them can make features disappear or misbehave.
- **Not in the plugin catalog.** It reaches into the app's markup, so it fails the catalog's desktop surface check (`hermes plugins validate` reports this).
- **What it reads and stores.** It asks your Hermes backend for the session list and per-session stats, and reads the app's saved "show archived" setting. The plugin's settings and the cached per-session stats are kept in the app's local plugin storage.
- **No LLM calls.** It never calls a model.

## Tests

The tests run the plugin in jsdom. They need Node.js (run on Node 20). From the repository root, with `DIR` set to a folder outside the repository:

    npm install --prefix DIR jsdom@26.1.0
    JSDOM_DIR=DIR node --test tests/plugin.test.mjs

## License

[MIT](LICENSE)
