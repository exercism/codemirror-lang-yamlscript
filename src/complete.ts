import { syntaxTree } from "@codemirror/language";
import { snippetCompletion } from "@codemirror/autocomplete";
import type {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { ysStd, specialForms, coreMacros, coreFunctions, coreVars } from "./builtins";
import { onlyAtCursor } from "./typed-word";

// A YAMLScript name, such as `x`, `is-paired`, `empty?` or `swap!`.
const Identifier = /^[a-zA-Z_][\w-]*[?!+*]*$/;
const wordBefore = /[a-zA-Z_][\w-]*[?!+*]*$/;

// Nothing is offered inside these, or while a new function name is typed.
const dontComplete = new Set([
  "String", "Regex", "Character", "Comment", "BlockScalar", "PlainScalar", "Tag",
  "Keyword", "Number", "DefName",
]);

function inNode(node: SyntaxNode | null, names: Set<string>) {
  for (let cur = node; cur; cur = cur.parent) if (names.has(cur.name)) return true;
  return false;
}

/// Snippets for YAMLScript's common forms.
export const snippets: readonly Completion[] = [
  snippetCompletion("defn ${name}(${params}):\n\t${}", { label: "defn", detail: "function", type: "keyword" }),
  snippetCompletion("defn- ${name}(${params}):\n\t${}", { label: "defn-", detail: "private function", type: "keyword" }),
  snippetCompletion("fn(${params}): ${}", { label: "fn", detail: "anonymous function", type: "keyword" }),
  snippetCompletion("if ${condition}:\n\tthen: ${}\n\telse: ${}", { label: "if", detail: "conditional", type: "keyword" }),
  snippetCompletion("when ${condition}:\n\t${}", { label: "when", detail: "conditional", type: "keyword" }),
  snippetCompletion("cond:\n\t${condition}: ${result}\n\telse: ${default}", { label: "cond", detail: "conditional", type: "keyword" }),
  snippetCompletion("each ${item} ${items}:\n\t${}", { label: "each", detail: "loop", type: "keyword" }),
  snippetCompletion("for ${item} ${items}:\n\t${}", { label: "for", detail: "list comprehension", type: "keyword" }),
  snippetCompletion("loop [${name} ${init}]:\n\tif ${condition}:\n\t\trecur(${next})\n\t\t${result}", { label: "loop", detail: "loop with recur", type: "keyword" }),
  snippetCompletion("${name} =: ${value}", { label: "=:", detail: "binding", type: "keyword" }),
];

const header = snippetCompletion("!YS-v0\n\n${}", { label: "!YS-v0", detail: "YAMLScript header", type: "keyword" });

const builtinOptions: readonly Completion[] = [
  ...ysStd.map((label) => ({ label, type: "function", detail: "ys::std" })),
  ...specialForms.map((label) => ({ label, type: "keyword", detail: "special form" })),
  ...coreMacros.map((label) => ({ label, type: "keyword", detail: "macro" })),
  ...coreFunctions.map((label) => ({ label, type: "function" })),
  ...coreVars.map((label) => ({ label, type: "variable" })),
  { label: "true", type: "constant" },
  { label: "false", type: "constant" },
  { label: "nil", type: "constant" },
];

// The cursor is at the start of the file's code, so the `!YS-v0` header can
// go there.
function atFileStart(state: EditorState, from: number) {
  return /^(\s*#.*\n|\s*\n)*\s*$/.test(state.sliceDoc(0, from));
}

/// Completes ys::std and clojure.core names, the constants and the
/// snippets. At the start of the file it offers the `!YS-v0` header.
export const builtinCompletionSource: CompletionSource = (context: CompletionContext) => {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1);
  const tag = context.matchBefore(/![\w/-]*$/);
  if (tag && atFileStart(context.state, tag.from)) {
    return { from: tag.from, options: [header], validFor: /^![\w/-]*$/ };
  }
  if (inNode(inner, dontComplete) || inDefinition(context)) return null;
  const word = context.matchBefore(wordBefore);
  if (!word && !context.explicit) return null;
  const from = word ? word.from : context.pos;
  const options = atFileStart(context.state, from) ? [header, ...snippets, ...builtinOptions] : [...snippets, ...builtinOptions];
  return { from, options, validFor: Identifier };
};

// A new function name or parameter is being typed, as in `defn f‸` or
// `defn f(a b‸)`. Until the line ends with its ":", the line isn't a key
// yet, so the text before the cursor decides.
const typingDefinition = /^\s*(defn-?|defmacro)\s+([\w?!+*-]*|\S+\([^)]*)$/;

function inDefinition(context: CompletionContext) {
  const line = context.state.doc.lineAt(context.pos);
  return typingDefinition.test(context.state.sliceDoc(line.from, context.pos));
}

// These words bind names, as in `loop [n 0 acc []]:` or `for x xs, y ys:`.
const bindingWords = new Set([
  "let", "loop", "for", "each", "doseq", "dotimes", "binding",
  "if-let", "when-let", "if-some", "when-some", "when-first",
]);

type Names = Map<string, string>;

// Adds the names bound by a pattern such as `x`, `*rest`, `[a b]` or
// `{:keys [a]}`.
function addPattern(state: EditorState, node: SyntaxNode, type: string, names: Names) {
  if (node.name == "VariableName") {
    const name = state.sliceDoc(node.from, node.to);
    if (name != "_" && !names.has(name)) names.set(name, type);
  } else if (node.name == "Splat") {
    const name = state.sliceDoc(node.from + 1, node.to);
    if (!names.has(name)) names.set(name, type);
  } else if (node.name == "Vector" || node.name == "Map" || node.name == "AssignTarget") {
    for (let child = node.firstChild; child; child = child.nextSibling) addPattern(state, child, type, names);
  }
}

// The parameters of `fn(a b)`, `fn [a b]` or `fn([a b] body)`.
function addFnParams(state: EditorState, fn: SyntaxNode, names: Names) {
  const params = fn.getChild("ParamList") || fn.getChild("Vector");
  if (!params) return;
  const first = params.firstChild?.nextSibling;
  if (params.name == "ParamList" && first?.name == "Vector") addPattern(state, first, "variable", names);
  else
    for (let child = params.firstChild; child; child = child.nextSibling) addPattern(state, child, "variable", names);
}

// The names bound by a binding word at the start of a key or a list. A
// single vector holds name and value pairs, and otherwise the forms after
// the word are the pairs.
function addBindings(state: EditorState, word: SyntaxNode, names: Names) {
  if (!bindingWords.has(state.sliceDoc(word.from, word.to))) return;
  const forms: SyntaxNode[] = [];
  for (let child = word.nextSibling; child; child = child.nextSibling) {
    if (child.type.isError || child.name == "Comment" || child.name == ")") continue;
    forms.push(child);
  }
  const pairs = forms.length == 1 && forms[0].name == "Vector" ? vectorItems(forms[0]) : forms;
  for (let i = 0; i < pairs.length; i += 2) addPattern(state, pairs[i], "variable", names);
}

function vectorItems(vector: SyntaxNode) {
  const items: SyntaxNode[] = [];
  for (let child = vector.firstChild; child; child = child.nextSibling) {
    if (child.type.isError || child.name == "Comment" || /^[-+]?[\[\]]$/.test(child.name)) continue;
    items.push(child);
  }
  return items;
}

// The names that a node makes visible inside itself.
function addScope(state: EditorState, node: SyntaxNode, names: Names) {
  switch (node.name) {
    case "Mapping":
    case "CompactMapping":
      for (let entry = node.firstChild; entry; entry = entry.nextSibling) {
        if (entry.name == "FunctionDefinition") {
          const name = entry.getChild("DefName");
          const text = name && state.sliceDoc(name.from, name.to);
          if (text && !names.has(text)) names.set(text, "function");
        } else if (entry.name == "Assignment") {
          const target = entry.getChild("AssignTarget");
          const value = target?.nextSibling?.nextSibling;
          if (target) addPattern(state, target, value?.name == "FnExpression" ? "function" : "variable", names);
        }
      }
      break;
    case "FunctionDefinition": {
      const params = node.getChild("ParamList");
      if (params) for (let child = params.firstChild; child; child = child.nextSibling) addPattern(state, child, "variable", names);
      break;
    }
    case "FnExpression":
      addFnParams(state, node, names);
      break;
  }
  // A key such as `fn(x):` or `loop [n 0]:` binds names for the whole entry,
  // and a list such as `(fn [x] ...)` or `(let [a 1] ...)` binds them for
  // the rest of the list.
  const holder = node.name == "Pair" || node.name == "ExplicitPair" ? node.getChild("Key") : node;
  if (!holder || node.name == "FnExpression") return;
  for (let child = holder.firstChild; child; child = child.nextSibling) {
    if (child.name == "FnExpression") addFnParams(state, child, names);
  }
  const first = holder.firstChild?.name == "(" ? holder.firstChild.nextSibling : holder.firstChild;
  if (first?.name == "ControlKeyword" && (holder.name == "Key" || holder.name == "ParenthesizedExpression")) {
    addBindings(state, first, names);
  }
}

/// Completes the functions, bindings and parameters defined in the file that
/// are in scope at the cursor.
export const localCompletionSource: CompletionSource = (context: CompletionContext): CompletionResult | null => {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1);
  if (inNode(inner, dontComplete) || inDefinition(context)) return null;
  const word = context.matchBefore(wordBefore);
  if (!word && !context.explicit) return null;
  const names: Names = new Map();
  for (let node: SyntaxNode | null = inner; node; node = node.parent) addScope(context.state, node, names);
  // The name being typed is in the tree as a name of its own, and offering
  // it back as its own completion helps nobody.
  if (word) names.delete(word.text);
  const written = [...names].filter(([label]) => !onlyAtCursor(context, label));
  const options = written.map(([label, type]) => ({ label, type, boost: 1 }));
  return { from: word ? word.from : context.pos, options, validFor: Identifier };
};
