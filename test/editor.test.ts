// The grammar tests check the tree. These check what the tree is for: that the
// highlighter tags the right nodes, that new lines are indented under keys,
// and that entries fold.

import { expect, test } from "bun:test";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, foldable, getIndentation } from "@codemirror/language";
import { yamlscript, yamlscriptLanguage } from "../dist/index.js";

const probe = tagHighlighter([
  { tag: t.definitionKeyword, class: "definition" },
  { tag: t.controlKeyword, class: "control" },
  { tag: t.meta, class: "meta" },
  { tag: t.number, class: "number" },
  { tag: t.string, class: "string" },
  { tag: t.character, class: "char" },
  { tag: t.regexp, class: "regexp" },
  { tag: t.atom, class: "atom" },
  { tag: t.bool, class: "bool" },
  { tag: t.null, class: "null" },
  { tag: t.lineComment, class: "comment" },
  { tag: t.definition(t.function(t.variableName)), class: "defFunction" },
  { tag: t.definition(t.variableName), class: "defVariable" },
  { tag: t.function(t.variableName), class: "call" },
  { tag: t.function(t.propertyName), class: "method" },
  { tag: t.special(t.variableName), class: "special" },
  { tag: t.variableName, class: "variable" },
  { tag: t.propertyName, class: "property" },
  { tag: t.operator, class: "operator" },
  { tag: t.definitionOperator, class: "defOperator" },
]);

function classes(code: string) {
  const tree = yamlscriptLanguage.parser.parse(code);
  const found: { [text: string]: string } = {};
  // A name keeps the class of its first appearance.
  highlightTree(tree, probe, (from, to, cls) => {
    found[code.slice(from, to)] ??= cls;
  });
  return found;
}

test("the highlighter tags each kind of token", () => {
  const code = [
    "!YS-v0",
    "# note",
    "defn score(points *more):",
    "  total =: points.map(inc):sum",
    "  if total > 10: 'big'",
    "  else: \\\\A",
    "  =>: [nil true :key /re/ 1.5 more.$name]",
    "dirs =::",
    "  north: east",
  ].join("\n");
  const found = classes(code);
  expect(found["!YS-v0"]).toBe("meta");
  expect(found["# note"]).toBe("comment");
  expect(found["defn"]).toBe("definition");
  expect(found["score"]).toBe("defFunction");
  expect(found["points"]).toBe("defVariable");
  expect(found["*more"]).toBe("special");
  expect(found["total"]).toBe("defVariable");
  expect(found["="]).toBe("defOperator");
  expect(found["map"]).toBe("method");
  expect(found["inc"]).toBe("variable");
  expect(found["sum"]).toBe("call");
  expect(found["if"]).toBe("control");
  expect(found["else"]).toBe("control");
  expect(found["=>"]).toBe("control");
  expect(found[">"]).toBe("operator");
  expect(found["10"]).toBe("number");
  expect(found["'big'"]).toBe("string");
  expect(found["\\\\A"]).toBe("char");
  expect(found["nil"]).toBe("null");
  expect(found["true"]).toBe("bool");
  expect(found[":key"]).toBe("atom");
  expect(found["/re/"]).toBe("regexp");
  expect(found["$name"]).toBe("special");
  expect(found["north"]).toBe("property");
  expect(found["east"]).toBe("string");
});

function indentAfter(code: string) {
  const doc = code + "\n";
  const state = EditorState.create({ doc, extensions: [yamlscript()] });
  ensureSyntaxTree(state, doc.length, 5000);
  return getIndentation(state.update({}).state, doc.length);
}

test("a line after a key is indented under it", () => {
  expect(indentAfter("defn f(x):")).toBe(2);
  expect(indentAfter("defn f(x):\n  cond:")).toBe(4);
  expect(indentAfter("x =::")).toBe(2);
  expect(indentAfter("lyrics =: |")).toBe(2);
  expect(indentAfter("defn f(x):\n  x + 1")).toBe(2);
  expect(indentAfter("defn f(x):\n  if x: 1 # done:")).toBe(2);
  expect(indentAfter("x =: 1")).toBe(0);
});

test("definitions and keys with blocks fold", () => {
  const code = "defn f(x):\n  cond:\n    x: 1\n    else: 2\n\ny =: 1\n";
  const state = EditorState.create({ doc: code, extensions: [yamlscript()] });
  ensureSyntaxTree(state, code.length, 5000);
  const s = state.update({}).state;
  expect(foldable(s, 0, s.doc.line(1).to)).not.toBeNull();
  expect(foldable(s, s.doc.line(2).from, s.doc.line(2).to)).not.toBeNull();
  expect(foldable(s, s.doc.line(6).from, s.doc.line(6).to)).toBeNull();
});

test("broken code still parses to the end", () => {
  // If a tokenizer gives an empty token in these, the parser will loop forever.
  for (const code of ["defn c)\n :", "x: 1\ndefn c)\n :\n", "a =::\n  b:\n :"]) {
    expect(yamlscriptLanguage.parser.parse(code).length).toBe(code.length);
  }
});
