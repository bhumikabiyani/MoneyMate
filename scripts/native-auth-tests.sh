#!/usr/bin/env bash
# Compiles the platform-independent part of the google-credential module (nonce
# generation and hashing) with its JVM tests and runs them. Same toolchain as
# scripts/native-inbox-tests.sh. The Credential Manager calls need a device build.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/modules/google-credential/android/src/main/java/expo/modules/googlecredential"
TEST="$ROOT/modules/google-credential/android/src/jvmTest/kotlin/GoogleCredentialNativeTests.kt"

JAVA_HOME="${JAVA_HOME:-}"
if [ -z "$JAVA_HOME" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
  JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
fi
JAVA="${JAVA_HOME:+$JAVA_HOME/bin/}java"
"$JAVA" -version >/dev/null 2>&1 || { echo "SKIP: no JDK found (set JAVA_HOME)"; exit 2; }

KLIB="${KOTLIN_LIB:-$(ls -d "$HOME"/.gradle/wrapper/dists/gradle-*/*/gradle-*/lib 2>/dev/null | sort | tail -1)}"
[ -f "$(ls "$KLIB"/kotlin-compiler-embeddable-*.jar 2>/dev/null | head -1)" ] || { echo "SKIP: Kotlin compiler jars not found (set KOTLIN_LIB)"; exit 2; }

cp_of() { ls "$KLIB"/$1-*.jar | head -1; }
COMPILER_CP="$(cp_of kotlin-compiler-embeddable):$(cp_of kotlin-stdlib):$(cp_of kotlin-script-runtime):$(cp_of kotlin-reflect):$(cp_of kotlin-daemon-embeddable):$(cp_of kotlinx-coroutines-core-jvm):$(cp_of annotations)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

"$JAVA" --enable-native-access=ALL-UNNAMED -cp "$COMPILER_CP" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -nowarn -jvm-target 17 -cp "$(cp_of kotlin-stdlib)" -d "$OUT" \
  "$SRC/NonceFactory.kt" "$TEST"

"$JAVA" -cp "$OUT:$(cp_of kotlin-stdlib)" GoogleCredentialNativeTestsKt
