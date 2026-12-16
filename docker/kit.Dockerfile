# syntax=docker/dockerfile:1
# lamproom:kit: Lamproom's own programs (node, git, rg, bash, claude, opencode, pnpm, npm) with their glibc,
# mounted read-only at /opt/lrkit into any Linux image, glibc or musl. Build lamproom:cli first, then from the repo root:
#   docker build -f docker/kit.Dockerfile -t lamproom:kit .
FROM lamproom:cli AS src

FROM debian:bookworm-slim AS build
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends patchelf >/dev/null && rm -rf /var/lib/apt/lists/*
# lamproom:cli's libraries (merged /usr: /lib is /usr/lib), to resolve against; the wildcard drops the arch folder.
COPY --from=src /usr/lib/*-linux-gnu/ /src/lib/
COPY --from=src /usr/local/bin/node /usr/bin/git /usr/bin/rg /bin/bash /k/bin/
COPY --from=src /usr/lib/git-core/ /k/libexec/git-core/
COPY --from=src /usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe /usr/local/lib/node_modules/opencode-ai/bin/opencode.exe /k/libexec/
COPY --from=src /usr/local/lib/node_modules/npm/ /k/lib/node_modules/npm/
COPY --from=src /usr/local/lib/node_modules/pnpm/ /k/lib/node_modules/pnpm/
COPY --from=src /etc/ssl/certs/ca-certificates.crt /k/etc/ssl/certs/
COPY --from=src /usr/share/git-core/templates/ /k/share/git-core/templates/
RUN <<'EOF'
set -eu
case "$(uname -m)" in
  aarch64) L=ld-linux-aarch64.so.1 ;;
  x86_64) L=ld-linux-x86-64.so.2 ;;
  *) echo "no kit for $(uname -m)" >&2; exit 1 ;;
esac
K=/opt/lrkit
cp -L /src/lib/$L /k/lib/
elf() { [ -f "$1" ] && [ ! -L "$1" ] && [ "$(head -c4 "$1" | od -An -c | tr -d ' ')" = '177ELF' ]; }
# Every library the programs load, resolved the way the kit runs them: the kit loader with only the kit's lib folder.
for f in /k/bin/* /k/libexec/git-core/* /k/libexec/*.exe; do
  elf "$f" || continue
  /src/lib/$L --list --library-path /src/lib "$f" | awk '$2 == "=>" { print $3 }' | while read -r lib; do
    case "$lib" in /src/lib/*) cp -nL "$lib" /k/lib/ ;; *) echo "$f needs $lib, not in lamproom:cli" >&2; exit 1 ;; esac
  done
done
# Patch node, git, rg, bash and git's helpers. RPATH (not RUNPATH) so their libraries' own dependencies come from the kit too.
# claude.exe and opencode.exe are Bun binaries with an appended payload that patchelf breaks: they run through the loader.
for f in /k/bin/* /k/libexec/git-core/*; do
  elf "$f" && patchelf --set-interpreter $K/lib/$L --force-rpath --set-rpath $K/lib "$f"
done
# Under the loader a Bun program's process.execPath is the loader, so Claude Code's embedded ripgrep (itself, run as
# `rg`) fails: USE_BUILTIN_RIPGREP=0 sends its Grep tool to the rg on PATH.
for n in claude opencode; do
  printf '#!/bin/sh\n' > /k/bin/$n
  [ $n = claude ] && echo 'export USE_BUILTIN_RIPGREP=0' >> /k/bin/$n
  printf 'exec %s/lib/%s --library-path %s/lib %s/libexec/%s.exe "$@"\n' $K $L $K $K $n >> /k/bin/$n
done
printf '#!/bin/sh\nexec %s/bin/node %s/lib/node_modules/pnpm/bin/pnpm.cjs "$@"\n' $K $K > /k/bin/pnpm
printf '#!/bin/sh\nexec %s/bin/node %s/lib/node_modules/npm/bin/npm-cli.js "$@"\n' $K $K > /k/bin/npm
chmod 755 /k/bin/claude /k/bin/opencode /k/bin/pnpm /k/bin/npm
cat > /k/env <<ENV
GIT_EXEC_PATH=$K/libexec/git-core
SSL_CERT_FILE=$K/etc/ssl/certs/ca-certificates.crt
GIT_SSL_CAINFO=$K/etc/ssl/certs/ca-certificates.crt
GIT_TEMPLATE_DIR=$K/share/git-core/templates
SHELL=$K/bin/bash
ENV
EOF

FROM scratch
COPY --from=build /k /
