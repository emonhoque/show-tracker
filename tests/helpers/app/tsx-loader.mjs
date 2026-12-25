// Shared pieces of the module-loader hooks that several test files register for themselves.
//
// Each test file keeps its own `registerHooks({ resolve, load })`: the stub sets, the modules that are
// transpiled and the specifier rules differ on purpose. Only the two steps that were copied verbatim live here.
import { readFileSync } from 'node:fs'
import ts from 'typescript'

/** A `load` result that transpiles one TypeScript/TSX source for Node (React automatic runtime). */
export function transpileTsx(url, { es2022 = false } = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
    fileName: new URL(url).pathname, // a .ts file is not read as TSX, where `<T>(` would begin an element
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      ...(es2022 ? { target: ts.ScriptTarget.ES2022 } : {}),
    },
  })
  return { shortCircuit: true, format: 'module', source: outputText }
}

/** A `resolve` result that replaces `specifier` with the stub's source, or null when it is not stubbed. */
export function stubResolution(stubs, specifier) {
  if (!Object.hasOwn(stubs, specifier)) return null
  return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
}
