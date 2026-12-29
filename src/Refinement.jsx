import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, X, Search, ListTree } from "lucide-react";
import {
  refinement,
  formatRefinement,
  maxDepth,
} from "../shared/refinement.js";

function problem(node) {
  if (typeof node === "string") {
    if (!node.trim()) return "Fülle die leeren Felder aus oder entferne sie.";
    if (/[()]/.test(node) || /(^|\s)(AND|OR|UND|ODER)(\s|$)/.test(node))
      return "Nutze für Verknüpfungen die Schalter und Gruppen.";
    return "";
  }
  for (const child of node.children) {
    const error = problem(child);
    if (error) return error;
  }
  return "";
}

function Group({ node, change, remove, depth = 0 }) {
  const next = node.op === "and" ? "or" : "and";
  const setChildren = (children) => change({ ...node, children });
  const focus = useRef(false);
  const area = useRef(null);
  useEffect(() => {
    if (focus.current) {
      focus.current = false;
      area.current.lastElementChild?.querySelector("input")?.focus();
    }
  }, [node.children.length]);
  function add(child) {
    focus.current = true;
    setChildren([...node.children, child]);
  }
  return (
    <div
      className="logicGroup"
      data-op={node.op}
      role="group"
      aria-label={node.op === "and" ? "UND-Gruppe" : "ODER-Gruppe"}
    >
      <div className="logicBar">
        <div className="logicSwitch">
          {["and", "or"].map((op) => (
            <button
              type="button"
              key={op}
              aria-pressed={node.op === op}
              onClick={() => change({ ...node, op })}
            >
              {op === "and" ? "UND" : "ODER"}
            </button>
          ))}
        </div>
        {remove && (
          <button type="button" onClick={remove} aria-label="Gruppe entfernen">
            <X />
          </button>
        )}
      </div>
      <div ref={area}>
        {node.children.map((child, i) => {
          const update = (value) =>
            setChildren(node.children.map((v, j) => (i === j ? value : v)));
          const drop = () =>
            setChildren(node.children.filter((_, j) => i !== j));
          return (
            <div key={i}>
              {i > 0 && (
                <div className="logicJoin">
                  {node.op === "and" ? "und" : "oder"}
                </div>
              )}
              {typeof child === "string" ? (
                <div className="logicRow">
                  <input
                    aria-label={"Begriff " + (i + 1)}
                    value={child}
                    maxLength={512}
                    placeholder={
                      node.op === "or" ? "Alternative" : "Suchbegriff"
                    }
                    onChange={(e) => update(e.target.value)}
                  />
                  {node.children.length > 1 && (
                    <button
                      type="button"
                      aria-label={"Begriff " + (i + 1) + " entfernen"}
                      onClick={drop}
                    >
                      <X />
                    </button>
                  )}
                </div>
              ) : (
                <Group
                  node={child}
                  change={update}
                  remove={
                    node.children.length === 1 ? () => setChildren([""]) : drop
                  }
                  depth={depth + 1}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="logicAdd">
        <button type="button" onClick={() => add("")}>
          <Plus />
          Begriff
        </button>
        {depth < maxDepth && (
          <button
            type="button"
            onClick={() => add({ op: next, children: ["", ""] })}
          >
            <Plus />
            {next === "or" ? "ODER" : "UND"}-Gruppe
          </button>
        )}
      </div>
    </div>
  );
}

function Editor({ value, apply, close }) {
  const dialog = useRef(null);
  const [node, setNode] = useState(() => {
    const tree = refinement(value).tree ?? value;
    return typeof tree === "string" ? { op: "and", children: [tree] } : tree;
  });
  const preview = formatRefinement(node);
  const empty =
    node.children.length === 1 &&
    typeof node.children[0] === "string" &&
    !preview;
  const error = empty
    ? ""
    : problem(node) ||
      (preview.length > 512
        ? "Maximal 512 Zeichen verwenden."
        : refinement(preview).error);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      className="logicDialog"
      aria-label="Begriffe verknüpfen"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target.tagName === "INPUT")
          e.preventDefault();
      }}
    >
      <div className="logicHeading">
        <h2>Begriffe verknüpfen</h2>
        <button type="button" onClick={close} aria-label="Abbrechen">
          <X />
        </button>
      </div>
      <div className="logicScroll">
        <p>
          Bei <b>UND</b> müssen alle Begriffe passen, bei <b>ODER</b> reicht
          einer. Gruppen wirken wie Klammern.
        </p>
        {!preview.trim() && (
          <button
            type="button"
            className="logicExample"
            onClick={() => setNode(refinement("TSG (Meta OR Evolution)").tree)}
          >
            Beispiel laden · TSG (Meta OR Evolution)
          </button>
        )}
        <Group node={node} change={setNode} />
      </div>
      <div className="logicFoot">
        <div className="logicPreview" aria-live="polite">
          {error || preview || "Keine Einschränkung"}
        </div>
        <div className="logicBar">
          <button
            type="button"
            onClick={() => setNode({ op: "and", children: [""] })}
          >
            Leeren
          </button>
          <button
            type="button"
            className="primary"
            disabled={!!error || (empty && !value)}
            onClick={() => apply(preview)}
          >
            Übernehmen
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

export default function Refinement({ value = "", change, watch = false }) {
  const [editing, edit] = useState(false);
  const { error } = refinement(value);
  return (
    <div className="refineBox">
      <div className="within">
        <Search />
        <input
          type="text"
          maxLength={512}
          aria-label={
            watch
              ? "Ergebnissuche für diesen Auftrag"
              : "In den Ergebnissen suchen"
          }
          aria-invalid={!!error}
          placeholder={watch ? "Weitere Begriffe" : "In den Ergebnissen suchen"}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
        {value && (
          <button
            type="button"
            aria-label="Suche in den Ergebnissen leeren"
            onClick={() => change("")}
          >
            <X />
          </button>
        )}
      </div>
      <button
        type="button"
        aria-haspopup="dialog"
        className="logicOpen"
        onClick={() => edit(true)}
      >
        <ListTree />
        UND / ODER
      </button>
      {error && <div role="alert">{error}</div>}
      {editing && (
        <Editor
          value={value}
          close={() => edit(false)}
          apply={(v) => {
            change(v);
            edit(false);
          }}
        />
      )}
    </div>
  );
}
