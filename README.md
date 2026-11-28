# YAMLScript language support for CodeMirror

![NPM Version](https://img.shields.io/npm/v/@exercism/codemirror-lang-yamlscript)

This repo contains the CodeMirror 6 language support for [YAMLScript](https://yamlscript.org/) (YS), the language taught on [Exercism's YAMLScript track](https://exercism.org/tracks/yamlscript).
It has a Lezer grammar, highlighting, indentation, folding and autocomplete.

## How the grammar works

A YAMLScript file is a YAML document whose keys and values are code, as in `defn score(x y):` or `if x > 0: 'positive'`.
So the grammar has two layers:

- The external tokenizers in `src/tokens.ts` handle the YAML layer.
  They track indentation, decide which lines are mapping keys (a line with `: ` outside quotes and brackets), and read block scalars and data-mode text.
- `src/syntax.grammar` describes the YAMLScript code inside keys and values: calls, `.` and `:` chains, infix operators, operator-first lists such as `(+ a b)`, literals and collections.

After `::` (or `=::`), a value is data, and plain text such as `north` is a string.
Another `::` inside data switches back to code.

The rules follow Exercism's tree-sitter grammar for YAMLScript, which the representer uses.

## Autocomplete

The completion offers:

- the functions in YAMLScript's `ys::std` library, and the `clojure.core` names that YAMLScript can call.
- snippets for `defn`, `defn-`, `fn`, `if`, `when`, `cond`, `each`, `for`, `loop` and `=:`, and the `!YS-v0` header at the start of a file.
- the functions and bindings defined in the file, where they are in scope.
  Top-level `defn` names and bindings are offered everywhere.
  A function's parameters, the bindings in a block, and the names bound by `loop`, `for`, `each`, `let` and `fn` are offered inside them.

It offers nothing inside strings, comments, regular expressions or data-mode text, or while a new function name or parameter is typed.

## What it doesn't parse yet

- YAML flow mappings with `: ` inside braces, such as `{a: 1}`.
- YAML anchors, aliases and document markers (`---`, `...`).
- Tags such as `!code` and `!data` parse as tags, and leave the mode as it is. Only `::` switches between code and data.
- String interpolation (`"$name"`) is part of the string, so names inside strings aren't completed or highlighted.

⚠️ To ensure that the package can be integrated on the Exercism website, don't change the packages' versions:

```json
"@codemirror/language": "^6.10.1",
"@lezer/highlight": "^1.2.0",
"@lezer/lr": "^1.4.0"
```

## Install

- NPM: `npm install @exercism/codemirror-lang-yamlscript`
- Yarn: `yarn add @exercism/codemirror-lang-yamlscript`
- Bun: `bun add @exercism/codemirror-lang-yamlscript`

## Prerequisites

- [Bun](https://bun.sh/)

## Resources

- [CodeMirror](https://codemirror.net/docs/)
- [Lezer](https://lezer.codemirror.net/docs/guide/)
  - [Writing a Grammar](https://lezer.codemirror.net/docs/guide/#writing-a-grammar)
  - [Examples](https://lezer.codemirror.net/examples/)
  - [Existing grammar files](https://github.com/search?q=org%3Alezer-parser+path%3A%2F.grammar%24%2F&type=code)

## Structure

The repo's source files are defined in [TypeScript](https://www.typescriptlang.org/).

The repo is structured as follows:

```text
.
├── src
│   ├── index.ts (the main plugin)
│   ├── complete.ts (the completion sources)
│   ├── builtins.ts (the ys::std and clojure.core names)
│   ├── tokens.ts (the tokenizers for the YAML layer)
│   ├── syntax.grammar (the Lezer grammar)
│   ├── syntax.grammar.d.ts (the grammar typings)
│   └── syntax.grammar.terms.d.ts (the typings for the grammar's terms)
├── test
│   ├── cases (test cases)
│   │   └ *.txt (test case)
│   ├── grammar.test.ts (the grammar tests)
│   ├── editor.test.ts (the highlighting, indentation and folding tests)
│   └── completion.test.ts (the completion tests)
├── index.html (dev server file)
├── rollup.config.js (bundling config)
├── tsconfig.json (TypeScript config)
└── vite.config.js (vite dev server config)
```

## Setup

Run `bun install` to install all dependencies.

## Developing

To help with development, run `bun run dev`.
This will start a [Vite](https://vite.dev/) dev server (usually at http://localhost:5173/) that renders the `index.html` file.
The `#editor` element gets populated with some sample source code of your choosing and then it will get transformed by the grammar defined in `src/syntax.grammar`.
Any changes to the grammar will auto-refresh the dev server's rendered contents.

## Testing

The `test/cases` directory contains the grammar's test files.
The grammar uses the tokenizers in `src/tokens.ts`, so the tests use the built parser in `dist/`.
Run `bun run test` to build the package and run the tests.

Note: test (case) files should be relatively small and focus on a single aspect of a grammar.

## Publishing

Run `bun publish` to publish the plugin to NPM.
