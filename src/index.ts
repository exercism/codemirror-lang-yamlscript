import { parser } from "./syntax.grammar";
import {
  LRLanguage,
  LanguageSupport,
  foldInside,
  foldNodeProp,
  indentService,
  syntaxTree,
} from "@codemirror/language";
import { styleTags, tags as t } from "@lezer/highlight";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { builtinCompletionSource, localCompletionSource, snippets } from "./complete";

// Folding an entry keeps its key line in view, which says what was folded
// away.
function foldBody(node: SyntaxNode, state: EditorState) {
  const line = state.doc.lineAt(node.from);
  return node.to > line.to ? { from: line.to, to: node.to } : null;
}

// YAML's indentation decides where a block ends, so the tree can't say where
// a new line belongs. The line above decides. A line that ends a key with
// ":" or "::", starts a block scalar, or leaves a bracket open is followed by
// one indented under it. Any other line is followed by one at its own
// indentation.
const opensBlock = /(:|::|[|>][-+0-9]*|\(|\[|\{)$/;

const indentYamlscript = indentService.of((context, pos) => {
  const inside = syntaxTree(context.state).resolveInner(pos, -1).name;
  if (inside == "BlockScalar" || inside == "String") return null;

  let line = context.lineAt(pos, -1);
  while (!/\S/.test(line.text) && line.from > 0) line = context.lineAt(line.from - 1, -1);
  if (!/\S/.test(line.text)) return 0;

  const code = line.text.replace(/(^|\s)#.*$/, "").trimEnd();
  const base = context.lineIndent(line.from);
  return opensBlock.test(code) ? base + context.unit : base;
});

export const yamlscriptLanguage = LRLanguage.define({
  name: "yamlscript",
  parser: parser.configure({
    props: [
      foldNodeProp.add({
        "Pair Assignment FunctionDefinition ExplicitPair DataPair": foldBody,
        "SequenceItem DataItem": foldBody,
        "ArgList ParamList ParenthesizedExpression Vector Map Set AnonymousFunction": foldInside,
      }),
      styleTags({
        Comment: t.lineComment,
        Tag: t.meta,
        "defn defn- defmacro fn": t.definitionKeyword,
        'ControlKeyword "=>"': t.controlKeyword,
        Boolean: t.bool,
        Nil: t.null,
        Number: t.number,
        "String BlockScalar PlainScalar": t.string,
        "DataKey/PlainScalar": t.propertyName,
        Character: t.character,
        Regex: t.regexp,
        Keyword: t.atom,
        DefName: t.definition(t.function(t.variableName)),
        "FunctionDefinition/ParamList/VariableName FnExpression/ParamList/VariableName FnExpression/Vector/VariableName":
          t.definition(t.variableName),
        "AssignTarget/VariableName AssignTarget/Vector/VariableName": t.definition(t.variableName),
        "CallExpression/VariableName ChainCall/FunctionName": t.function(t.variableName),
        "CallExpression/MemberExpression/PropertyName CallExpression/LeadingMember/PropertyName": t.function(
          t.propertyName,
        ),
        VariableName: t.variableName,
        PropertyName: t.propertyName,
        "Variable Splat": t.special(t.variableName),
        "Operator KeyOperator PostfixOperator": t.operator,
        AssignOp: t.definitionOperator,
        ".": t.derefOperator,
        '"\\\\\'"': t.operator,
        '"(" ")" "\\\\("': t.paren,
        '"[" "]" "-[" "+["': t.squareBracket,
        '"{" "}" "-{" "+{" "\\\\{"': t.brace,
      }),
    ],
  }),
  languageData: {
    commentTokens: { line: "#" },
    closeBrackets: { brackets: ["(", "[", "{", '"', "'"] },
  },
});

/// YAMLScript language support, with completion for ys::std and clojure.core
/// names, snippets, and the names defined in the file.
export function yamlscript() {
  return new LanguageSupport(yamlscriptLanguage, [
    indentYamlscript,
    yamlscriptLanguage.data.of({ autocomplete: localCompletionSource }),
    yamlscriptLanguage.data.of({ autocomplete: builtinCompletionSource }),
  ]);
}

export { parser, snippets, localCompletionSource, builtinCompletionSource };
