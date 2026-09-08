# Deploying to the VM

## On the build machine (Windows)

```powershell
.\build_docker_tar.ps1
```

This produces `jcc-automation.tar`. Copy that file to the VM.

## On the VM

**First, set the address users will actually type into their browser.** Edit
`docker-compose.yml` and change `APP_BASE_URL` from `localhost` to the VM's
hostname or IP:

```yaml
    environment:
      - APP_BASE_URL=http://vpwdv060-r1:8033
```

or pass it without editing the file:

```bash
export APP_BASE_URL=http://vpwdv060-r1:8033
```

Then:

```bash
docker load -i jcc-automation.tar
docker compose up -d
```

### Why APP_BASE_URL matters

Every link the app emails is built from it — the one-click **Approve this JCC**
button, the supplier acknowledgement page, password resets. Left as `localhost`,
those links resolve to the *recipient's own machine*, so the approve button opens
nothing for everyone except someone sitting at the server.

If it is unset the app omits the approve button rather than emailing a broken one,
and the container prints a warning at startup.

Check what a running container is using:

```bash
docker exec jcc-automation printenv APP_BASE_URL
```

---

## If `docker load` fails with "blobs/json: no such file or directory"

The tar was saved in **OCI layout** and the VM's Docker is too old to read it.

Docker 25+ (and any daemon using the containerd image store) writes images as a
`blobs/sha256/<digest>` tree with an `oci-layout` marker. Older daemons expect the
**legacy v1 format**: one `<hash>/layer.tar` directory per layer and a top-level
`<hash>.json` config. Given an OCI tar, the old daemon reads `manifest.json`, sees
`"Config": "blobs/sha256/…"`, and resolves it the old way — landing on `blobs/json`,
which does not exist.

`docker save` has no format flag; the format comes from the builder. `build_docker_tar.ps1`
therefore builds with `docker buildx build --output type=docker,dest=…`, whose docker
exporter writes the legacy format, and then checks the archive for an `oci-layout`
entry before you copy 600 MB across the network.

To check an existing tar by hand:

```bash
tar -tf jcc-automation.tar | grep -v '^blobs/'
```

- Legacy (loads on the VM): `manifest.json`, `repositories`, `<hash>/…`
- OCI (will fail): `oci-layout`, `index.json`, `blobs/…`

## File naming

The archive is `jcc-automation.tar` — **hyphens, not underscores**. `jcc_automation.tar`
does not exist and will fail with a different, more confusing error.
