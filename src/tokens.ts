// These tokenizers handle the YAML layer of YAMLScript, which a Lezer grammar
// can't describe on its own:
//
// - Indentation. Like Python's grammar, they give indent, dedent and newline
//   tokens. A line that is more indented than its block, in a place where no
//   new block can start, continues the expression before it, as YAML's
//   multi-line plain scalars do.
// - Mapping keys. YAML reads a line as a mapping entry when it holds a ": "
//   outside quotes and brackets. At the start of each entry the tokenizer
//   reads ahead to the end of the line and gives a zero-width keyStart token
//   if it finds one, so the parser knows to read a key.
// - The ":" and "::" that end a key, the ":" of `x:f` chains, the "- " of
//   sequence items, "|" and ">" block scalars, and plain text in data mode.
//
// The rules follow Exercism's tree-sitter grammar for YAMLScript, which the
// representer uses.

import { ContextTracker, ExternalTokenizer, InputStream, Stack } from "@lezer/lr";
import {
  indent,
  seqIndent,
  dedent,
  newline,
  compactStart,
  keyStart,
  seqDash,
  explicitKey,
  colon,
  doubleColon,
  chainColon,
  KeyOperator,
  BlockScalar,
  PlainScalar,
  callParen,
  ControlKeyword,
} from "./syntax.grammar.terms";

const NEWLINE = 10,
  CR = 13,
  SPACE = 32,
  TAB = 9,
  HASH = 35,
  COLON = 58,
  DASH = 45,
  QUESTION = 63,
  PIPE = 124,
  GT = 62,
  PAREN_OPEN = 40,
  PAREN_CLOSE = 41,
  BRACKET_OPEN = 91,
  BRACKET_CLOSE = 93,
  BRACE_OPEN = 123,
  BRACE_CLOSE = 125,
  DOUBLE_QUOTE = 34,
  SINGLE_QUOTE = 39,
  BACKSLASH = 92,
  SLASH = 47,
  PLUS = 43;

const isLineEnd = (ch: number) => ch < 0 || ch == NEWLINE || ch == CR;
const isBlank = (ch: number) => ch == SPACE || ch == TAB || isLineEnd(ch);
const isIdentStart = (ch: number) =>
  (ch >= 97 && ch <= 122) || (ch >= 65 && ch <= 90) || ch == 95;
const isIdentChar = (ch: number) => isIdentStart(ch) || (ch >= 48 && ch <= 57) || ch == DASH;

// After a newline or a keyStart, the parser's error recovery can end an
// entry without reading any text, and would then take another zero-width
// token at the same place, forever. So the context remembers which of these
// came last since the last real token, and the tokenizer won't repeat it.
const AFTER_TEXT = 0,
  AFTER_NEWLINE = 1,
  AFTER_KEY_START = 2;

class IndentContext {
  readonly hash: number;
  private variants: (IndentContext | undefined)[] = [];
  constructor(
    readonly parent: IndentContext | null,
    readonly indent: number,
    // A sequence written at its key's indentation, as in "key:\n- a\n- b",
    // ends at the first line at that indentation that isn't a "- " item.
    readonly sequence: boolean,
    readonly layout: number,
  ) {
    this.hash = ((parent ? (parent.hash * 31) | 0 : 0) + indent * 8 + (sequence ? 4 : 0) + layout) | 0;
  }

  with(layout: number): IndentContext {
    if (layout == this.layout) return this;
    return (this.variants[layout] ??= new IndentContext(this.parent, this.indent, this.sequence, layout));
  }
}

const top = new IndentContext(null, 0, false, AFTER_TEXT);

// The column of the input's position, counting a tab as reaching the next
// multiple of 8.
function columnOf(input: InputStream): number {
  let start = 0;
  while (!isLineEnd(input.peek(start - 1))) start--;
  let column = 0;
  for (let i = start; i < 0; i++) {
    column = input.peek(i) == TAB ? column + 8 - (column % 8) : column + 1;
  }
  return column;
}

// The column of the input's position if only spaces and tabs come before it on
// its line, and -1 otherwise. The first line has no line break before it, so
// it gives -1 too.
function lineStartColumn(input: InputStream): number {
  for (let i = -1; ; i--) {
    const ch = input.peek(i);
    if (ch < 0) return -1;
    if (isLineEnd(ch)) break;
    if (ch != SPACE && ch != TAB) return -1;
  }
  return columnOf(input);
}

export const trackIndent = new ContextTracker<IndentContext>({
  start: top,
  shift(context, term, _stack, input) {
    if (term == indent || term == seqIndent || term == compactStart) {
      return new IndentContext(context.with(AFTER_TEXT), columnOf(input), term == seqIndent, AFTER_NEWLINE);
    }
    if (term == dedent) return context.parent || context;
    if (term == newline) return context.with(AFTER_NEWLINE);
    if (term == keyStart) return context.with(AFTER_KEY_START);
    return context.with(AFTER_TEXT);
  },
  hash: (context) => context.hash,
});

// Reads from the start of an entry to the end of its line, and says whether
// the line holds a ": " (or a ":" at its end) outside brackets, quotes and
// comments.
function lineHasKey(input: InputStream): boolean {
  let prev = 0;
  let depth = 0;
  for (let i = 0; ; i++) {
    const ch = input.peek(i);
    if (isLineEnd(ch)) return false;

    if (ch == HASH && (prev == 0 || prev == SPACE || prev == TAB)) return false;

    // A quote inside a plain scalar, as in `don't: 2`, is an ordinary
    // character.
    const quoteCanStart =
      prev == 0 || prev == SPACE || prev == TAB || prev == PAREN_OPEN ||
      prev == BRACKET_OPEN || prev == BRACE_OPEN || prev == DASH || prev == PLUS;

    if (ch == DOUBLE_QUOTE && quoteCanStart) {
      for (i++; ; i++) {
        const c = input.peek(i);
        if (isLineEnd(c)) return false;
        if (c == BACKSLASH) i++;
        else if (c == DOUBLE_QUOTE) break;
      }
      prev = DOUBLE_QUOTE;
      continue;
    }

    if (ch == SINGLE_QUOTE && quoteCanStart) {
      for (i++; ; i++) {
        const c = input.peek(i);
        if (isLineEnd(c)) return false;
        if (c == SINGLE_QUOTE) {
          if (input.peek(i + 1) == SINGLE_QUOTE) i++;
          else break;
        }
      }
      prev = SINGLE_QUOTE;
      continue;
    }

    // A character literal such as \\( or \\: hides the character after it.
    if (ch == BACKSLASH) {
      if (input.peek(i + 1) == BACKSLASH) i += 2;
      prev = 120;
      continue;
    }

    // A regex literal.
    if (
      ch == SLASH &&
      (prev == 0 || prev == SPACE || prev == PAREN_OPEN || prev == BRACKET_OPEN || prev == BRACE_OPEN) &&
      !isBlank(input.peek(i + 1))
    ) {
      for (i++; ; i++) {
        const c = input.peek(i);
        if (isLineEnd(c)) return false;
        if (c == BACKSLASH) i++;
        else if (c == SLASH) break;
      }
      prev = SLASH;
      continue;
    }

    if (ch == PAREN_OPEN || ch == BRACKET_OPEN || ch == BRACE_OPEN) depth++;
    if ((ch == PAREN_CLOSE || ch == BRACKET_CLOSE || ch == BRACE_CLOSE) && depth > 0) depth--;

    if (ch == COLON && depth == 0 && isBlank(input.peek(i + 1))) return true;

    prev = ch;
  }
}

export const layout = new ExternalTokenizer(
  (input, stack: Stack) => {
    const context: IndentContext = stack.context;
    const next = input.next;

    if (next < 0) {
      if (context.parent && stack.canShift(dedent)) input.acceptToken(dedent);
      return;
    }
    if (isBlank(next) || next == HASH) return;

    const column = context.layout == AFTER_TEXT ? lineStartColumn(input) : -1;
    if (column >= 0) {
      const dashLine = next == DASH && isBlank(input.peek(1));
      if (column > context.indent) {
        if (stack.canShift(indent)) return input.acceptToken(indent);
      } else if (column == context.indent) {
        if (context.sequence && !dashLine && stack.canShift(dedent)) return input.acceptToken(dedent);
        if (dashLine && !context.sequence && stack.canShift(seqIndent)) return input.acceptToken(seqIndent);
        if (stack.canShift(newline)) return input.acceptToken(newline);
      } else if (stack.canShift(dedent)) {
        return input.acceptToken(dedent);
      }
    }

    if (next == DASH && isBlank(input.peek(1))) {
      if (stack.canShift(seqDash)) return input.acceptToken(seqDash, 1);
      if (context.layout == AFTER_TEXT && stack.canShift(compactStart)) return input.acceptToken(compactStart);
    }
    if (next == QUESTION && isBlank(input.peek(1)) && stack.canShift(explicitKey)) {
      return input.acceptToken(explicitKey, 1);
    }
    if (context.layout == AFTER_KEY_START) return;
    const compact = context.layout == AFTER_TEXT && stack.canShift(compactStart);
    if ((compact || stack.canShift(keyStart)) && lineHasKey(input)) {
      input.acceptToken(compact ? compactStart : keyStart);
    }
  },
  { contextual: true },
);

// The ":" that ends a key is followed by a space or the end of the line, and
// so is "::". A ":" right after a value and before a name, as in `text:uc`,
// chains a call. Any other ":" starts a keyword such as `:name`.
const chainable = (ch: number) =>
  isIdentChar(ch) || ch == PAREN_CLOSE || ch == BRACKET_CLOSE || ch == BRACE_CLOSE ||
  ch == QUESTION || ch == 33 || ch == 42 || ch == PLUS;

export const colons = new ExternalTokenizer(
  (input, stack) => {
    if (input.next != COLON) return;
    const after = input.peek(1);
    if (isBlank(after)) {
      if (stack.canShift(colon)) input.acceptToken(colon, 1);
    } else if (after == COLON) {
      if (isBlank(input.peek(2)) && stack.canShift(doubleColon)) input.acceptToken(doubleColon, 2);
    } else if (isIdentStart(after) && chainable(input.peek(-1)) && stack.canShift(chainColon)) {
      input.acceptToken(chainColon, 1);
    }
  },
  { contextual: true },
);

const binaryOperators = new Set([
  "+", "-", "*", "/", "%", "**", "==", "!=", "<", ">", "<=", ">=",
  "&&", "||", "&&&", "|||", "=~", "!~", "..", "...", "->", "->>",
]);
const operatorChars = new Set("+-*/%<>=!&|.~".split("").map((c) => c.charCodeAt(0)));

// `a +: b` means `a + b`: a key can end with an operator, and its value is
// the operator's right side.
export const keyOperators = new ExternalTokenizer(
  (input, stack) => {
    if (!operatorChars.has(input.next)) return;
    let length = 0;
    while (operatorChars.has(input.peek(length))) length++;
    if (input.peek(length) != COLON) return;
    const after = input.peek(length + 1) == COLON ? length + 2 : length + 1;
    if (!isBlank(input.peek(after))) return;
    let text = "";
    for (let i = 0; i < length; i++) text += String.fromCharCode(input.peek(i));
    if (binaryOperators.has(text) && stack.canShift(KeyOperator)) input.acceptToken(KeyOperator, length);
  },
  { contextual: true },
);

// A "|" or ">" block scalar takes every following line that is blank or more
// indented than the block that holds its key.
export const blockScalars = new ExternalTokenizer(
  (input, stack) => {
    if ((input.next != PIPE && input.next != GT) || !stack.canShift(BlockScalar)) return;
    let i = 1;
    for (let ch = input.peek(i); ch == DASH || ch == PLUS || (ch >= 48 && ch <= 57); ch = input.peek(++i));
    if (!isBlank(input.peek(i))) return;
    while (!isLineEnd(input.peek(i))) i++;
    let end = i;
    const parent = (stack.context as IndentContext).indent;
    while (input.peek(i) >= 0) {
      if (input.peek(i) == CR) i++;
      if (input.peek(i) == NEWLINE) i++;
      let column = 0;
      while (input.peek(i) == SPACE) {
        i++;
        column++;
      }
      if (isLineEnd(input.peek(i))) {
        if (input.peek(i) < 0) break;
        continue;
      }
      if (column <= parent) break;
      while (!isLineEnd(input.peek(i))) i++;
      end = i;
    }
    input.acceptToken(BlockScalar, end);
  },
  { contextual: true },
);

// In data mode, after "::", text such as `north` or `the old lady` is a
// string. It runs to the end of the line, a ": " or a " #" comment, and
// more indented lines continue it. Numbers,
// booleans and nil keep their own tokens.
const notPlainStart = new Set("-?:,[]{}#&*!|>'\"%@`\\".split("").map((c) => c.charCodeAt(0)));
const ownToken = /^(-?\d+(\.\d+)?([eE][-+]?\d+)?|true|false|nil)$/;

export const plainScalars = new ExternalTokenizer(
  (input, stack) => {
    if (isBlank(input.next) || input.next == HASH || !stack.canShift(PlainScalar)) return;
    // A line that continues a multi-line scalar can start with any character.
    const continues = lineStartColumn(input) > (stack.context as IndentContext).indent;
    if (notPlainStart.has(input.next) && !continues) return;
    let end = 0;
    let text = "";
    for (let i = 0; ; i++) {
      const ch = input.peek(i);
      if (isLineEnd(ch)) break;
      if (ch == COLON && isBlank(input.peek(i + 1))) break;
      if (ch == COLON && input.peek(i + 1) == COLON && isBlank(input.peek(i + 2))) break;
      if (ch == HASH && (input.peek(i - 1) == SPACE || input.peek(i - 1) == TAB)) break;
      text += String.fromCharCode(ch);
      if (ch != SPACE && ch != TAB) end = i + 1;
    }
    if (end == 0 || ownToken.test(text.trim())) return;
    input.acceptToken(PlainScalar, end);
  },
  { contextual: true },
);

// `f(x)` calls f, and `f (x)` is f followed by a parenthesized expression, so
// a "(" right after a name or a closing bracket opens an argument list.
export const callParens = new ExternalTokenizer(
  (input, stack) => {
    if (input.next != PAREN_OPEN) return;
    const prev = input.peek(-1);
    if (
      (isIdentChar(prev) || prev == PAREN_CLOSE || prev == BRACKET_CLOSE || prev == BRACE_CLOSE ||
        prev == QUESTION || prev == 33 || prev == 42 || prev == PLUS) &&
      stack.canShift(callParen)
    ) {
      input.acceptToken(callParen, 1);
    }
  },
  { contextual: true },
);

// These words start most YAMLScript forms. They are highlighted as keywords
// where a form can start: first in a key, a value or a parenthesized list.
// Followed by "(" or ".", as in `if(a b c)`, they are ordinary names.
const controlWords = new Set([
  "if", "if-not", "if-let", "if-some", "when", "when-not", "when-let", "when-some", "when-first",
  "cond", "condp", "case", "else", "then", "do", "loop", "recur", "let", "each", "for",
  "doseq", "dotimes", "while", "try", "catch", "finally", "throw", "binding",
]);

export const controlKeywords = new ExternalTokenizer(
  (input, stack) => {
    if (!isIdentStart(input.next)) return;
    let length = 0;
    let text = "";
    for (let ch = input.next; isIdentChar(ch) || ch == QUESTION || ch == 33; ch = input.peek(++length)) {
      text += String.fromCharCode(ch);
    }
    const after = input.peek(length);
    if (after == PAREN_OPEN || after == 46 || (after == COLON && !isBlank(input.peek(length + 1)))) return;
    if (controlWords.has(text) && stack.canShift(ControlKeyword)) input.acceptToken(ControlKeyword, length);
  },
  { contextual: true },
);
