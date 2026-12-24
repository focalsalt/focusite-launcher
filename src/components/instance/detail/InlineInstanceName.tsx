import React, { useRef, useState } from "react";
import { Tip } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";

interface InlineInstanceNameProps {
  name: string;
  /** The instance is launching or running, so its name cannot change now. */
  busy: boolean;
  onRename: (newName: string) => void;
}

/** The instance name as a heading that turns into a text field in place: Enter or leaving saves, Esc cancels. */
export const InlineInstanceName: React.FC<InlineInstanceNameProps> = ({ name, busy, onRename }) => {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  // Enter and the blur it causes must not both save.
  const finished = useRef(false);

  const start = () => {
    if (busy) {
      toast(toUserMessage("E_INSTANCE_BUSY"), "error");
      return;
    }
    finished.current = false;
    setDraft(name);
  };

  const finish = (save: boolean) => {
    if (finished.current || draft === null) return;
    finished.current = true;
    const trimmed = draft.trim();
    setDraft(null);
    if (!save || trimmed === name) return;
    if (!trimmed) {
      toast(t.inst.nameEmpty, "error");
      return;
    }
    onRename(trimmed);
  };

  return (
    <h1 className="text-xl font-black tracking-tight text-white drop-shadow-md [&_div]:min-w-0">
      {draft === null ? (
        <Tip label={t.inst.renameAttr} className="max-w-full">
          <button
            type="button"
            onClick={start}
            aria-label={t.inst.renameAttr}
            className="-mx-1.5 min-w-0 truncate rounded-md px-1.5 text-left transition-colors hover:bg-white/10"
          >
            {name}
          </button>
        </Tip>
      ) : (
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // The dialog this opens moves focus in mid-keypress; without this its close button would be clicked.
              e.preventDefault();
              finish(true);
            } else if (e.key === "Escape") {
              finish(false);
            }
          }}
          onBlur={() => finish(true)}
          onFocus={(e) => e.currentTarget.select()}
          aria-label={t.inst.renameAttr}
          autoComplete="off"
          autoFocus
          className="-mx-1.5 w-full min-w-[12rem] rounded-md bg-black/40 px-1.5 text-xl font-black tracking-tight text-white outline-none ring-1 ring-brand-light/60"
        />
      )}
    </h1>
  );
};
