import { useState } from "react";
import { Confirm } from "@/components/confirm";

/** Closes a dialog, but asks first when that would throw away what was typed. */
export function useDiscard(dirty: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  return {
    onOpenChange: (open: boolean) => {
      if (open) return;
      if (dirty) setAsking(true);
      else onClose();
    },
    confirm: (
      <Confirm open={asking} title="Discard what you typed?" action="Discard" onClose={() => setAsking(false)} onConfirm={onClose}>
        It has not been saved.
      </Confirm>
    ),
  };
}
