#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
: "${GRAVIT_HOME:?Set GRAVIT_HOME to your Gravit 5.5.5 LaunchServer directory}"
cp="$GRAVIT_HOME/LaunchServer.jar:$GRAVIT_HOME/libraries/*"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p build
javac -proc:none --release 21 -cp "$cp" -d "$out" module/src/net/logixy/webplay/*.java
jar cfm build/LogixyWebPlay_module.jar module/MANIFEST.MF -C "$out" .
javac -proc:none --release 21 -cp "$out:$cp" -d "$out" tests/*.java
for test in GrantStoreTest WebPlayApiTest; do
    java -ea -cp "$out:$cp" "$test"
done
