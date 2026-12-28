import { load as parse } from "cheerio";

// cheerio's text and selector functions recurse and overflow the call stack on
// extremely nested pages (domutils < 4.1). Real shop pages stay far below this.
const MAX_DEPTH = 1000;

function checkDepth(root) {
  let node = root,
    depth = 0;
  while (node) {
    if (node.firstChild) {
      if (++depth > MAX_DEPTH) throw Error("Seite zu tief verschachtelt.");
      node = node.firstChild;
      continue;
    }
    while (node && !node.nextSibling) {
      node = node.parent;
      depth--;
    }
    node = node?.nextSibling;
  }
}

export function load(html) {
  const $ = parse(html);
  checkDepth($.root()[0]);
  return $;
}
