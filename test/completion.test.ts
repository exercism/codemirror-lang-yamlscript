// These tests put the cursor at the `‸` in each snippet of code and ask every
// completion source the language provides what it would offer there.

import { expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { CompletionContext } from "@codemirror/autocomplete";
import type { CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { yamlscript } from "../dist/index.js";

async function labelsAt(code: string, explicit = false) {
  const pos = code.indexOf("‸");
  const doc = code.slice(0, pos) + code.slice(pos + 1);
  // A new state parses for a short time and then stops, which on a busy machine
  // leaves the tree unfinished. This finishes the parse, and the empty
  // transaction hands the finished tree to the state.
  const created = EditorState.create({ doc, extensions: [yamlscript()] });
  ensureSyntaxTree(created, doc.length, 5000);
  const state = created.update({}).state;
  const context = new CompletionContext(state, pos, explicit);
  const sources = state.languageDataAt<CompletionSource>("autocomplete", pos);
  const labels: string[] = [];
  for (const source of sources) {
    const result = (await source(context)) as CompletionResult | null;
    if (result) for (const option of result.options) labels.push(option.label);
  }
  return labels;
}

async function offers(code: string, ...names: string[]) {
  const labels = await labelsAt(code);
  for (const name of names) expect(labels).toContain(name);
}

async function withholds(code: string, ...names: string[]) {
  const labels = await labelsAt(code);
  for (const name of names) expect(labels).not.toContain(name);
}

test("the header is offered at the start of the file", async () => {
  await offers("!‸", "!YS-v0");
  await offers("# A comment\n!Y‸", "!YS-v0");
  await withholds("!YS-v0\n\nx =: !‸", "!YS-v0");
});

test("snippets, ys::std and clojure.core names are offered", async () => {
  await offers("!YS-v0\n\nde‸", "defn", "defn-");
  await offers("!YS-v0\n\ndefn f(x):\n  co‸", "cond");
  await offers("!YS-v0\n\ndefn f(x):\n  ea‸", "each");
  await offers("!YS-v0\n\ndefn f(x):\n  lo‸", "loop");
  await offers("!YS-v0\n\ndefn f(x):\n  i‸", "if", "inc");
  await offers("!YS-v0\n\ndefn f(x): x.sp‸", "split");
  await offers("!YS-v0\n\ndefn f(x): sa‸", "say");
  await offers("!YS-v0\n\ndefn f(x): x:u‸", "uc");
  await offers("!YS-v0\n\ndefn f(x): fil‸", "filter", "filterv");
  await offers("!YS-v0\n\ndefn f(x): swa‸", "swap!");
});

test("nothing is offered in strings, comments or a new function's name", async () => {
  await withholds("!YS-v0\n\ndefn f(x): 'sa‸'", "say");
  await withholds("!YS-v0\n\n# sa‸", "say");
  await withholds("!YS-v0\n\ndefn sa‸", "say");
  await withholds("!YS-v0\n\ndefn f(a b‸):", "b", "say");
  await withholds("!YS-v0\n\ndefn f(a b‸", "b", "say");
});

test("top-level functions and bindings are offered everywhere", async () => {
  const code = "!YS-v0\n\nlimit =: 10\n\ndefn double(x): x * 2\n\ndefn main():\n  dou‸";
  await offers(code, "double", "limit");
  await offers("!YS-v0\n\ndefn main(): helper(1)\n\ndefn helper(n): n\n\nx =: he‸", "helper", "main");
});

test("a parameter is offered in its own function only", async () => {
  await offers("!YS-v0\n\ndefn area(width height):\n  wid‸", "width", "height");
  await withholds("!YS-v0\n\ndefn area(width height): width\n\ndefn other(): wid‸", "width", "height");
  await offers("!YS-v0\n\ndefn f(first *rest): fi‸", "first", "rest");
});

test("bindings in a block are offered inside that block only", async () => {
  await offers("!YS-v0\n\ndefn f(x):\n  doubled =: x * 2\n  dou‸", "doubled");
  await withholds("!YS-v0\n\ndefn f(x):\n  doubled =: x * 2\n  =>: doubled\n\ndefn g(): dou‸", "doubled");
  await offers("!YS-v0\n\ndefn f(robot):\n  px py =: robot.position\n  =>: p‸", "px", "py");
  await offers("!YS-v0\n\ndefn f(queue):\n  -[head *tail] =: queue\n  =>: he‸", "head", "tail");
});

test("loop, for and fn bindings are offered in their bodies", async () => {
  await offers("!YS-v0\n\ndefn f(list):\n  loop [result [] remaining list]:\n    rem‸", "result", "remaining");
  await offers("!YS-v0\n\ndefn f(n):\n  loop acc 0, k n:\n    ac‸", "acc", "k");
  await offers("!YS-v0\n\ndefn f(xs):\n  for [score letters] xs, letter letters:\n    le‸", "letter", "letters", "score");
  await offers("!YS-v0\n\ndefn f(xs):\n  each item xs:\n    say: it‸", "item");
  await withholds("!YS-v0\n\ndefn f(list):\n  loop [result []]:\n    result\n  =>: res‸", "result");
  await offers("!YS-v0\n\ndefn f():\n  fn(a b): a‸", "a", "b");
  await offers("!YS-v0\n\ndefn f(xs): map(fn([[_ count chr]] (chr * c‸)) xs)", "count", "chr");
  await offers("!YS-v0\n\ndefn f(xs): reduce((fn [acc c] (c + ac‸)) xs)", "acc", "c");
});
