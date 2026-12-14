// Node module hooks for running app TypeScript (src/**) in plain Node tests.
// - Transpiles .ts/.tsx with the project's own `typescript` devDependency
//   (type-only imports are elided, which Node's built-in type stripping can't do).
// - Resolves extensionless relative imports (`../types`) like Metro does.
// - Replaces `src/services/supabase.ts` with the in-memory fake, so tests never
//   need network access, credentials or a real Supabase project.
// - Replaces AsyncStorage, expo-secure-store, react-native (host components only),
//   react-native-android-widget, react-native-svg and the native google-credential and
//   expense-inbox modules with stubs.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const FAKE_SUPABASE_URL = new URL('./fakeSupabase.mjs', import.meta.url).href;
// React Native / native-module packages replaced by in-memory stubs in tests
const PACKAGE_STUBS = {
  '@react-native-async-storage/async-storage': new URL('./stubs/asyncStorage.mjs', import.meta.url).href,
  'expense-inbox': new URL('./stubs/expenseInbox.mjs', import.meta.url).href,
  'expo-secure-store': new URL('./stubs/secureStore.mjs', import.meta.url).href,
  'react-native': new URL('./stubs/reactNative.mjs', import.meta.url).href,
  'react-native-android-widget': new URL('./stubs/androidWidget.mjs', import.meta.url).href,
  'google-credential': new URL('./stubs/googleCredential.mjs', import.meta.url).href,
  'react-native-svg': new URL('./stubs/reactNativeSvg.mjs', import.meta.url).href,
};
const EXTENSIONS = ['.ts', '.tsx', '/index.ts', '/index.tsx'];

export function resolve(specifier, context, nextResolve) {
  if (PACKAGE_STUBS[specifier]) return { url: PACKAGE_STUBS[specifier], shortCircuit: true };
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  if (isRelative && context.parentURL?.startsWith('file:')) {
    const base = new URL(specifier, context.parentURL);
    const basePath = fileURLToPath(base);

    if (/[\\/]src[\\/]services[\\/](?:supabase|legacySupabase)(\.ts)?$/.test(basePath)) {
      return { url: FAKE_SUPABASE_URL, shortCircuit: true };
    }

    if (!existsSync(basePath) || !/\.[cm]?[jt]sx?$/.test(basePath)) {
      for (const ext of EXTENSIONS) {
        if (existsSync(basePath + ext)) {
          return { url: pathToFileURL(basePath + ext).href, shortCircuit: true };
        }
      }
    }
  }
  return nextResolve(specifier, context);
}

export function load(url, context, nextLoad) {
  if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
    const source = readFileSync(fileURLToPath(url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
        sourceMap: false,
      },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
