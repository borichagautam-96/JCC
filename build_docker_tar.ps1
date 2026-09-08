# Builds the JCC image and saves it as a tar the VM can actually load.
#
# THE PROBLEM THIS SOLVES
# -----------------------
# Docker 25+ (and any daemon with the containerd image store enabled) saves images
# in OCI layout: a `blobs/sha256/<digest>` tree plus `oci-layout` and `index.json`.
# Older daemons — including the one on the deployment VM — only understand the
# legacy Docker v1 format, where each layer is its own `<hash>/layer.tar` directory
# and `manifest.json` points at a `<hash>.json` config file.
#
# Hand an OCI tar to an old daemon and it reads manifest.json, sees
#   "Config": "blobs/sha256/0239..."
# and fails with:
#   open /home/docker/tmp/docker-import-<n>/blobs/json: no such file or directory
#
# `docker save` has no format flag. The switch is on the BUILDER: buildx's
# `docker` exporter writes the legacy format, so we build with buildx and load
# through it rather than saving whatever the daemon happens to hold.

$ErrorActionPreference = 'Stop'

$image   = 'jcc-automation:latest'
$outFile = 'jcc-automation.tar'

Write-Host "==> Building $image (legacy docker format, for older daemons)..."

# --output type=docker writes a v1-format tar directly from the builder, which is
# what the VM can read. This is the whole fix; everything else is unchanged.
docker buildx build --output "type=docker,dest=$outFile" -t $image .
if ($LASTEXITCODE -ne 0) { throw "buildx build failed with exit code $LASTEXITCODE" }

Write-Host "==> Verifying the archive is in the legacy format..."

# Trust but verify: an OCI tar has a top-level `oci-layout`, a legacy one does not.
# Catching this here beats discovering it after a 600 MB copy to the VM.
$entries = (tar -tf $outFile) -split "`n" | ForEach-Object { $_.Trim() }
if ($entries -contains 'oci-layout') {
    Write-Host ""
    Write-Host "ERROR: $outFile is still in OCI layout — the VM will not load it." -ForegroundColor Red
    Write-Host "buildx did not honour the docker exporter. Check 'docker buildx version'," -ForegroundColor Red
    Write-Host "or build on a machine whose Docker predates the containerd image store." -ForegroundColor Red
    exit 1
}
if (-not ($entries -contains 'manifest.json')) {
    Write-Host "ERROR: $outFile has no manifest.json — it is not a loadable image archive." -ForegroundColor Red
    exit 1
}

$sizeMb = [math]::Round((Get-Item $outFile).Length / 1MB, 1)
Write-Host ""
Write-Host "Done. $outFile ($sizeMb MB) is in the legacy format and will load on the VM." -ForegroundColor Green
Write-Host ""
Write-Host "Copy it across, then on the VM run:" -ForegroundColor Cyan
Write-Host "    docker load -i $outFile" -ForegroundColor Cyan
Write-Host ""
Write-Host "Note the file name uses HYPHENS, not underscores." -ForegroundColor Yellow
