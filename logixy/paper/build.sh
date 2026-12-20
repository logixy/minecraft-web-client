#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
: "${PAPER_HOME:?Path to installed Classic server}"
cp="$PAPER_HOME/versions/26.3/paper-26.3.jar"
echo "c4f91a9eda417d8c2ea72130ca97caa43e4bbc8149fb83e20f8969ce810637f0  $cp" | sha256sum -c -
cp="$cp:$(find "$PAPER_HOME/libraries" -name '*.jar' | sort -Vr | paste -sd:)"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p build
javac -proc:none --release 25 -encoding UTF-8 -cp "$cp" -d "$out" paper/ClassicNames.java
jar cf build/LogixyClassicNames.jar -C "$out" . -C paper plugin.yml
mkdir "$out/agent"
javac -proc:none --release 25 -encoding UTF-8 -d "$out/agent" paper/ProfileNames.java
echo 'Premain-Class: net.logixy.webplay.ProfileNames' > "$out/manifest"
jar cfm build/LogixyProfiles.jar "$out/manifest" -C "$out/agent" .
javac -proc:none --release 25 -encoding UTF-8 -cp "$cp" -d "$out" paper/ProfileNamesTest.java
java -javaagent:build/LogixyProfiles.jar -cp "$out:$cp" ProfileNamesTest
