import { useEffect, useRef } from "react";

// Keep clicks on a control or its panel interactive while dismissing outside clicks.
export function useDismiss(open, setOpen) {
  const trigger = useRef(null),
    panel = useRef(null);
  useEffect(() => {
    if (!open) return;
    function outside(event) {
      if (
        !trigger.current?.contains(event.target) &&
        !panel.current?.contains(event.target)
      )
        setOpen(false);
    }
    function escape(event) {
      if (event.key !== "Escape") return;
      if (panel.current?.contains(document.activeElement)) {
        const element = trigger.current;
        if (element?.matches("button, input, select, [tabindex]"))
          element.focus();
        else
          element?.querySelector("input, button, select, [tabindex]")?.focus();
      }
      setOpen(false);
    }
    document.addEventListener("click", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, setOpen]);
  return { trigger, panel };
}
