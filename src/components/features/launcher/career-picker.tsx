import { useEffect, useId, useRef, useState } from "react";
import { Truck, X } from "lucide-react";
import { type CareerChoice, type CareerSelection } from "./lib";
import { useLauncher } from "./provider";

export function CareerPicker() {
  const { bridge, launcher } = useLauncher();
  const request = launcher?.careerChoice;
  return bridge && request && (
    <CareerDialog key={request.token} request={request} respond={bridge.respondCareer} />
  );
}

function CareerDialog({ request, respond }: {
  request: CareerChoice;
  respond: (token: string, selection: CareerSelection) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [selected, setSelected] = useState(request.preferredIndex);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    (element.querySelector<HTMLInputElement>("input:checked") ??
      element.querySelector<HTMLInputElement>("input"))?.focus();
    return () => element.close();
  }, []);

  async function submit(selection: CareerSelection) {
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      if (await respond(request.token, selection)) return;
    } catch {
      // Keep the picker open so the player can retry.
    }
    setError("Ton choix n’a pas pu être envoyé. Réessaie.");
    setSubmitting(false);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); void submit(null); }}
      className="bg-background-muted text-foreground border-border-strong m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border scheme-dark open:flex backdrop:bg-black/65"
    >
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => { event.preventDefault(); if (selected >= 0) void submit(selected); }}
      >
        <header className="flex items-start gap-3 px-4 pt-5 sm:gap-4 sm:px-6 sm:pt-6">
          <span className="text-primary bg-primary/10 hidden size-11 shrink-0 place-items-center rounded-xl sm:grid">
            <Truck className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="hm-title text-foreground-intense text-2xl sm:text-[1.7rem]">Choisis une carrière ETS2</h2>
            <p id={descriptionId} className="text-foreground-muted mt-2 text-sm leading-relaxed">
              Choisis la carrière que tu vas ouvrir dans ETS2. Seuls les mods optionnels autorisés et actifs dans cette carrière seront chargés.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fermer le choix de carrière"
            className="text-foreground-muted hover:bg-background-strong hover:text-foreground-intense focus-visible:outline-primary -mt-1 -mr-1 grid size-9 shrink-0 place-items-center rounded-lg"
            disabled={submitting}
            onClick={() => void submit(null)}
          >
            <X className="size-4" aria-hidden />
          </button>
        </header>

        <div
          role="group"
          aria-label="Carrières ETS2"
          className="mx-4 my-5 flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto overscroll-contain p-1 [scrollbar-gutter:stable] sm:mx-6"
        >
          {request.careers.map((career, index) => (
            <label key={index} className="border-border bg-background has-checked:border-primary/70 has-checked:bg-primary/10 hover:border-border-strong has-focus-visible:outline-primary flex min-h-12 shrink-0 cursor-pointer items-start gap-3 rounded-xl border px-3 py-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-1">
              <input
                type="radio"
                name="ets2-career"
                className="accent-primary mt-0.5 size-4 shrink-0"
                checked={selected === index}
                disabled={submitting}
                onChange={() => setSelected(index)}
              />
              <span className="min-w-0 text-sm leading-5">
                <span dir="auto" className="text-foreground-intense block font-medium [overflow-wrap:anywhere]">{career.name}</span>
                {career.location && <span className="text-foreground-muted mt-0.5 block text-xs">{career.location === "Local" ? "Sur ce PC" : career.location}</span>}
              </span>
            </label>
          ))}
        </div>

        {error && <p role="alert" className="text-error px-4 pb-3 text-sm sm:px-6">{error}</p>}
        <footer className="border-border bg-background/60 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-4 sm:px-6">
          <button type="button" className="hm-btn hm-btn-quiet focus-visible:outline-primary !min-h-10 !px-3 !text-sm disabled:opacity-50" disabled={submitting} onClick={() => void submit("shared")}>
            Jouer avec les mods du serveur seulement
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" className="hm-btn hm-btn-quiet focus-visible:outline-primary !min-h-10 !px-3 !text-sm disabled:opacity-50" disabled={submitting} onClick={() => void submit(null)}>
              Annuler
            </button>
            <button type="submit" className="hm-btn focus-visible:outline-primary !min-h-10 !px-4 !text-sm disabled:opacity-50" disabled={selected < 0 || submitting}>
              Continuer
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
