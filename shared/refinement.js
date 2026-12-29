// The stored value remains a string so tabs and watches share the same syntax.
export const maxDepth = 5;
const operator = /(?:^|[\s()])(?:AND|OR|UND|ODER)(?=$|[\s()])/;
const group = (op, children) =>
  children.length === 1 ? children[0] : { op, children };

export function parseRefinement(value) {
  const text = value.trim();
  if (!operator.test(text)) return text;
  if (text.length > 512) throw Error("Maximal 512 Zeichen verwenden.");
  const tokens = text
    .split(/([()]|(?<![^\s()])(?:OR|ODER|AND|UND)(?![^\s()]))/)
    .map((s) => s.trim())
    .filter(Boolean);
  let i = 0;
  function level(depth) {
    if (depth > maxDepth)
      throw Error("Höchstens fünf Gruppen ineinander verschachteln.");
    const alternatives = [];
    let terms = [],
      expect = true;
    while (i < tokens.length && tokens[i] !== ")") {
      const token = tokens[i++];
      if (["OR", "ODER", "AND", "UND"].includes(token)) {
        if (expect) throw Error("Vor der Verknüpfung fehlt ein Begriff.");
        if (token === "OR" || token === "ODER") {
          alternatives.push(group("and", terms));
          terms = [];
        }
        expect = true;
      } else {
        if (token === "(") {
          terms.push(level(depth + 1));
          if (tokens[i++] !== ")")
            throw Error("Eine schließende Klammer fehlt.");
        } else terms.push(token);
        expect = false;
      }
    }
    if (expect) throw Error("Bitte ergänze den fehlenden Begriff.");
    alternatives.push(group("and", terms));
    return group("or", alternatives);
  }
  const result = level(0);
  if (i !== tokens.length) throw Error("Eine öffnende Klammer fehlt.");
  return result;
}

function compact(node) {
  if (typeof node === "string") return node;
  return group(node.op, node.children.map(compact));
}
export function formatRefinement(node) {
  return format(compact(node));
}
function format(node) {
  if (typeof node === "string") return node.trim();
  return node.children
    .map((child, i) => {
      const text = format(child);
      const grouped = typeof child !== "string" && child.children.length > 1;
      const join =
        i === 0 ? "" : node.op === "or" ? " OR " : grouped ? " " : " AND ";
      return join + (grouped ? "(" + text + ")" : text);
    })
    .join("");
}

// Cache the last parsed input, never a product or a result.
let last, compiled;
export function refinement(value) {
  const text = String(value ?? "").trim();
  if (last === text) return compiled;
  last = text;
  try {
    compiled = { tree: parseRefinement(text) };
  } catch (e) {
    compiled = { error: e.message };
  }
  return compiled;
}

export function testRefinement(node, matchesTerm) {
  if (typeof node === "string") return matchesTerm(node);
  const match = (child) => testRefinement(child, matchesTerm);
  return node.op === "and"
    ? node.children.every(match)
    : node.children.some(match);
}
