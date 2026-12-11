# EchoManager

[简体中文](README.zh-CN.md) · [Releases](https://github.com/in4pira10n/EchoManager/releases)

EchoManager is a lightweight, local-first process manager for registering and operating long-running applications on the host machine. It is written in Go and serves a browser-based interface built with vanilla JavaScript and EchoKit.

## Repository Layout

- `main.go` — small executable entry point.
- `internal/server/` — application server, authentication, device management, process control, and Go tests.
- `web/` — HTML, CSS, JavaScript, static assets, and `embed.go` for embedding the UI.
- `rsrc_windows_amd64.syso` — Windows amd64 executable icon resource.
- `assets/icons/` — canonical application icon source.
- `scripts/` — WinRM setup and icon-generation helpers.
- `config.example.json`, `go.mod`, and `go.sum` — sample runtime configuration and Go module metadata.

## Features

- Register, edit, start, stop, and remove application instances.
- Choose persistent services or one-shot tasks. One-shot tasks accept an execution parameter and track completed runs without requiring a service port.
- Track process state, PID, configured service port, and startup time.
- Capture each managed process's standard output and standard error in per-instance logs.
- Store cropped instance icons locally.
- Refresh instance state on demand; startup readiness is checked while a newly started process is settling.
- Access the manager from the host or another device on the local network with an administrator account.
- Register remote macOS / Linux devices over SSH and Windows devices over HTTPS WinRM, then manage their instances from the central Manager.
- Edit device names and avatars, including the local device, while keeping task cards in sync.
- Run ordered shortcuts to start, stop, restart, open, or toggle instances, with optional conditions based on instance state.
- Create automations triggered at a date and time, on a daily or repeating schedule, or when an instance changes state.
- Use the system, light, or dark appearance and a configurable accent color.

EchoManager starts the configured executable directly with argument and environment arrays on the selected target device. Local processes use Go's parameterized process APIs. Remote Unix processes are launched through a generated, quoted Bash script over SSH; remote Windows processes are launched through a generated PowerShell script over WinRM. Readiness is determined by whether the configured TCP port accepts connections; the manager does not call an application-specific HTTP health endpoint.

## Requirements

- Go 1.24 or later.
- Python 3 and Pillow are only needed to regenerate icon assets; see `scripts/requirements-icons.txt`.
- A separate [EchoKit checkout](https://github.com/in4pira10n/EchoKit). For EchoManager v0.0.3 and later, use EchoKit commit `f8d4a3f` or later for the refreshed SF Symbols. EchoManager serves EchoKit at `/kit/`.
- The EchoManager web interface and its own static assets are embedded in the built executable.
- Remote Unix-like targets need an SSH server and a `bash` shell. The Manager host must have the target host key in its own `~/.ssh/known_hosts`; host-key checking is never silently disabled.
- Remote Windows targets need PowerShell remoting over HTTPS (WinRM, normally port `5986`). The target certificate is verified by default; skipping verification is an explicit per-device setting for trusted LAN deployments only.

Set `ECHOKIT_DIR` to select an EchoKit checkout. Otherwise, a built executable searches for an `EchoKit` directory beside itself or beside its containing directory. When running from source, it also checks for `EchoKit` beside the current project directory. The required EchoKit component modules, styles, design tokens, and SF Symbols must be available at runtime. The server exposes only these runtime assets, not the rest of either source checkout.

On first launch, EchoManager opens an initialization page that follows the app's authentication-page layout. Enter the EchoKit root (the folder containing `css`, `components`, `tokens`, and `SFSymbols`) and create the first administrator account. After initialization, sign in with that account. Registration of additional administrator accounts requires authorization with an existing administrator's credentials. All registered accounts are administrators; visitor roles are not used. If the configured Kit path later becomes invalid, the initialization page requires an administrator login before saving a replacement path.

Runtime options can also be placed in an optional `config.json` beside the executable. Copy `config.example.json` as a starting point. If no executable-side file exists, EchoManager checks the current working directory, which is useful when running from source. Relative paths in the file are resolved from the file's directory. Environment variables override file values: `ECHOKIT_DIR`, `PORT`, and `ECHOMANAGER_DATA_DIR`. If `ECHOKIT_DIR` is set but invalid, it must be corrected in the environment because environment values intentionally take precedence over the setup page's saved config. The settings page's copy, icons, options, and browser preference defaults are centralized in `web/settings-config.js` and embedded at build time; rebuild after changing them.

## Install a Release

Download the archive for your OS and CPU from [GitHub Releases](https://github.com/in4pira10n/EchoManager/releases), extract it, and run `EchoManager` (`EchoManager.exe` on Windows). Make the EchoKit checkout available before setup. Open `http://127.0.0.1:3000` to configure EchoKit and create your first administrator. The release page includes `SHA256SUMS.txt` for checking downloads.

## Run from Source

Run the command from the EchoManager project directory to build and run the Go module. The web interface is embedded in the executable at compile time.

On macOS or Linux, with EchoKit at `../EchoKit`:

```sh
go run .
```

To override the configuration file from the environment:

```sh
ECHOKIT_DIR="/path/to/EchoKit" PORT=3000 go run .
```

On Windows PowerShell:

```powershell
$env:ECHOKIT_DIR = "C:\path\to\EchoKit"
$env:PORT = "3000"
go run .
```

Open `http://127.0.0.1:3000`. On first run, complete initialization and create the first administrator account. The manager defaults to port `3000`; set `PORT` to change it. When run from a terminal, startup diagnostics (including local/LAN URLs, data directory, and configuration path) are printed there. The quiet Windows desktop build does not open a console; its diagnostics are written to `logs/manager.log` under the configured data directory.

## Build

Build for the current platform from the project directory:

```sh
mkdir -p build
go build -o build/EchoManager .
```

Cross-compile a Windows x86-64 executable from macOS or Linux:

```sh
mkdir -p dist
GOOS=windows GOARCH=amd64 go build -o dist/EchoManager-windows-amd64.exe .
```

For a quiet Windows desktop launch, build with the GUI subsystem flag so no console window appears:

```sh
GOOS=windows GOARCH=amd64 go build -ldflags="-H=windowsgui" -o dist/EchoManager-windows-amd64.exe .
```

The quiet Windows desktop build starts as a background service and does not open a console or browser window. Local and LAN addresses and runtime diagnostics are written to `logs/manager.log` under the configured EchoManager data directory; open the local address from an existing browser when needed. The built executable can be launched from any working directory; its web interface and static assets are embedded. EchoKit is not embedded and must remain available through the default lookup locations or `ECHOKIT_DIR`.

## Application Icons

The canonical EchoManager brand icon is `assets/icons/EchoManager.png`. The browser favicon (`web/static/assets/favicon.ico`), PWA icons, page/app marks, macOS ICNS, and Windows amd64 executable resource are generated from this image. The root-level `rsrc_windows_amd64.syso` is automatically linked by Go when building for Windows amd64, so the executable carries the same application icon. `AppIcon.icns` is ready to place in a macOS app bundle's `Contents/Resources` directory under that name.

To regenerate the derived icon assets, install the optional Python dependency with `python3 -m pip install -r scripts/requirements-icons.txt`, then run `sh scripts/generate-icons.sh`. This requires Go, Python 3, Pillow, and network access for `rsrc`; macOS also uses `iconutil` to rebuild `AppIcon.icns`. The original image framing is preserved; exports are only downsampled to the standard platform sizes. Windows cross-builds use the committed `.syso` resource and do not need `rsrc` at build time.

## Devices and Remote Instances

EchoManager is a central manager: it runs on one host, while other computers are registered as target devices. All logged-in administrators see the same device and instance records. The Manager does not discover the LAN automatically and no target-side EchoManager Agent is required.

When adding a device in Settings:

- Choose `macOS / Linux` with `SSH`, or `Windows` with `HTTPS WinRM`.
- For SSH password authentication, enter the target account password. For SSH key authentication, enter an absolute private-key path on the Manager host.
- For WinRM, use the target Windows account and HTTPS port `5986`. The optional certificate bypass is intended only for a trusted LAN.
- Use `Test connection` after saving to update the device's online state. A connection test only probes the remote shell; it does not run a managed instance.

### Prepare a Windows Target for WinRM

The repository includes a Windows setup helper in `scripts/`. Copy both `configure-winrm-https.bat` and `configure-winrm-https.ps1` to the Windows target and keep them in the same folder. Double-click the `.bat` file; the PowerShell script requests Administrator elevation automatically. It asks for the central EchoManager host's IPv4 address, starts WinRM, configures an HTTPS listener on port `5986`, enables Basic authentication only for the HTTPS transport, and adds a Windows Firewall allow rule scoped to that Manager IP. It removes a newly-created HTTP listener and newly-enabled HTTP firewall rules; pre-existing HTTP configuration is left unchanged.

Before running it, connect the target to a trusted LAN and set that network profile to `Private` (or use an authenticated `Domain` profile). Find the Manager host's IPv4 address with `ipconfig` on the Manager machine; enter that address when prompted. Then add the Windows target in EchoManager using its LAN address, `Windows`, `HTTPS WinRM`, port `5986`, and a Windows account permitted to use PowerShell remoting and run the managed processes. For a local Windows account, use `COMPUTERNAME\username` or `.\username` if the plain username is not accepted.

The helper creates a self-signed certificate if the target does not already have an HTTPS WinRM listener. Because that certificate usually identifies the computer by DNS name rather than by its LAN IP, enable EchoManager's certificate-verification bypass for this device only when the connection stays on a trusted LAN. For normal certificate verification, install a trusted certificate whose identity matches the address EchoManager uses. The helper does not remove or rewrite pre-existing HTTP listeners or firewall rules; a pre-existing broad allow rule for TCP `5986` could permit more than the Manager host, so review existing inbound rules if this PC was previously configured for WinRM HTTPS.

An instance's executable path, arguments, environment, and configured service port are interpreted on its selected device. The `Go to page` action uses the target device address for remote instances and the current browser host for local instances. The Manager does not stop a process merely because its port matches: remote stop additionally verifies the recorded PID, executable path, and process start token/time.

## Data and Configuration

Unless `data_dir` in `config.json` or `ECHOMANAGER_DATA_DIR` is set, portable data is stored in `.echomanager-data` beside the EchoManager executable (when running from source, beside the project). The directory contains:

- `instances.json` — registered instance configuration and the latest saved state.
- `instances.json` also contains registered device connection metadata. Device passwords are encrypted and are not written in plaintext.
- `device-secrets.key` — private AES-GCM key used to decrypt saved device passwords. Keep it with `instances.json`; losing it requires re-entering device credentials.
- `users.json` — administrator usernames and bcrypt password hashes.
- `sessions.json` — active browser sessions and their seven-day expiration times; logging out removes the session.
- `logs/` — per-instance process output and error logs.
- `icons/` — uploaded instance icons.
- `settings.json` — shared application preferences, including the accent color and shortcut run-warning setting.
- `shortcuts.json` — ordered shortcut definitions, rules, actions, program references, selected colors, and SF Symbol names.

On first launch after upgrading, EchoManager copies the previous per-user `EchoManager` data directory into `.echomanager-data` if the new directory does not exist. The old directory is left untouched. Keep the data folder with the executable when moving the app to another computer; the target's executable paths and device credentials still need to be valid there. The executable's containing folder must be writable, or configure `data_dir` / `ECHOMANAGER_DATA_DIR` to a writable location. Set either option to choose a different data location. Runtime data should not be committed. Existing `control.token` files are no longer read or used. Authentication is provided by the administrator login; there is no separate LAN control token.

## Security Notes

The HTTP server listens on all network interfaces so that LAN access is possible. Both local and LAN users must sign in with an administrator account before viewing or controlling instances. Passwords are stored as bcrypt hashes; the browser session is held in an HttpOnly, SameSite cookie, expires after seven days, and remains valid across EchoManager restarts until it expires or the user logs out. Session records are stored in the protected manager data directory; protect that directory as you would other authentication secrets.

The built-in server uses plain HTTP. Do not expose it directly to the public internet or an untrusted network. Use EchoManager only on a trusted network with appropriate host firewall rules, and protect the manager data directory.

On refresh, EchoManager can adopt a locally started process only when its configured port has one listener, that listener's executable path matches the task, and a stable process-start identity can be read. Ambiguous or inaccessible processes are reported but not controlled. Before stopping an adopted process, EchoManager rechecks its PID, executable path, and start identity; it never stops a process based only on a matching port. Manager-launched processes retain their process-tree handling. Unix-like adopted processes receive `SIGTERM` and then `SIGKILL` if needed; Windows uses hidden `taskkill` invocations with a timeout.

Closing EchoManager stops its web service but leaves managed processes running. Start EchoManager again and refresh task status to revalidate and adopt matching local or remote processes.

## Development Checks

UI text is centralized in `web/static/strings/zh-CN.json`. See the
[text resource guide](web/static/strings/README.md) before adding user-facing
copy. The current catalog is Chinese only; translation can be added later.

```sh
go test ./...
go vet ./...
go build ./...
```

Cross-compile without attempting to run the foreign executable:

```sh
GOOS=windows GOARCH=amd64 go build -ldflags="-H=windowsgui" ./...
GOOS=linux GOARCH=amd64 go build ./...
```

## Project Status

EchoManager is under active development. There is currently no `LICENSE` file; until a license is added, no permission to reuse or redistribute this source should be assumed.
