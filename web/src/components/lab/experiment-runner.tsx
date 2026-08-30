"use client";

import * as React from "react";
import { FlaskConical, Play } from "lucide-react";
import { api, type EvalSetDto, type ExperimentDto } from "@/lib/api";
import { Button } from "@/components/primitives/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/primitives/dialog";
import { Field, Input, Switch } from "@/components/primitives/controls";
import { useToast } from "@/components/primitives/toast";
import { cn } from "@/lib/utils";
import { useAction } from "@/hooks/use-resource";

const MODES = ["hybrid", "semantic", "lexical"] as const;

/**
 * Runs one configuration of the retrieval + answer stack against a labelled
 * evaluation set. The set is fixed and the config varies — the opposite would
 * measure nothing.
 */
export function ExperimentRunner({
  evalSets,
  onComplete,
}: {
  evalSets: EvalSetDto[];
  onComplete: (experiment: ExperimentDto) => void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);

  const [name, setName] = React.useState("");
  const [evalSetId, setEvalSetId] = React.useState<string>("");
  const [mode, setMode] = React.useState<(typeof MODES)[number]>("hybrid");
  const [topK, setTopK] = React.useState("8");
  const [rerank, setRerank] = React.useState(true);

  React.useEffect(() => {
    if (!evalSetId && evalSets.length > 0) {
      setEvalSetId(evalSets.find((s) => s.isDefault)?.id ?? evalSets[0].id);
    }
  }, [evalSets, evalSetId]);

  const selected = evalSets.find((s) => s.id === evalSetId);

  const run = useAction(
    () =>
      api.runExperiment({
        name: name.trim(),
        evalSetId: evalSetId || null,
        caseId: selected?.caseId ?? null,
        config: {
          retrievalMode: mode,
          topK: Number(topK) || 8,
          rerank,
        },
      }),
    {
      onSuccess: (experiment) => {
        toast({
          tone: experiment.status === "SUCCEEDED" ? "success" : "warning",
          title:
            experiment.status === "SUCCEEDED"
              ? `Graded ${experiment.itemCount} questions in ${(experiment.durationMs / 1000).toFixed(1)}s`
              : "Experiment failed",
          description: experiment.error ?? experiment.name,
        });
        setOpen(false);
        setName("");
        onComplete(experiment);
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Could not run", description: e.message }),
    },
  );

  const nameInvalid = name.trim().length < 2;

  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        <Play />
        Run experiment
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Run an experiment</DialogTitle>
            <DialogDescription>
              The evaluation set stays fixed while the configuration changes. Every
              question is re-retrieved and re-answered, so a run takes as long as the
              pipeline actually takes.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 px-4 py-3">
            <Field
              label="Run name"
              htmlFor="exp-name"
              required
              hint="Name the variable you changed, not the date — the timestamp is stored anyway."
              error={name.length > 0 && nameInvalid ? "At least two characters." : undefined}
            >
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="top-k 8, rerank on"
              />
            </Field>

            <div className="space-y-1.5">
              <span className="label-micro">Evaluation set</span>
              {evalSets.length === 0 ? (
                <p className="rounded-sm border border-dashed border-line px-2.5 py-2 text-xs text-ink-tertiary">
                  No labelled set exists yet. Run the seed script to create the gold
                  set of graded questions.
                </p>
              ) : (
                <div
                  role="radiogroup"
                  aria-label="Evaluation set"
                  className="flex flex-wrap gap-1.5"
                >
                  {evalSets.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={s.id === evalSetId}
                      onClick={() => setEvalSetId(s.id)}
                      className={cn(
                        "rounded-xs border px-2 py-1 text-xs transition-colors duration-fast",
                        s.id === evalSetId
                          ? "border-accent/50 bg-accent/[0.08] text-ink"
                          : "border-line bg-surface-2 text-ink-secondary hover:text-ink",
                      )}
                    >
                      {s.name}
                      <span className="ml-1.5 font-mono text-2xs text-ink-tertiary">
                        {s.itemCount}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="label-micro">Retrieval mode</span>
              <div
                role="radiogroup"
                aria-label="Retrieval mode"
                className="flex flex-wrap gap-1.5"
              >
                {MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={m === mode}
                    onClick={() => setMode(m)}
                    className={cn(
                      "rounded-xs border px-2 py-1 text-xs capitalize transition-colors duration-fast",
                      m === mode
                        ? "border-accent/50 bg-accent/[0.08] text-ink"
                        : "border-line bg-surface-2 text-ink-secondary hover:text-ink",
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 items-end gap-3">
              <Field label="Top K" htmlFor="exp-topk" hint="Chunks passed to the generator">
                <Input
                  mono
                  inputMode="numeric"
                  value={topK}
                  onChange={(e) => setTopK(e.target.value)}
                />
              </Field>
              <label className="flex h-8 items-center justify-between gap-3 rounded-sm border border-line bg-surface-2 px-2.5">
                <span className="text-xs text-ink-secondary">Reranking</span>
                <Switch checked={rerank} onCheckedChange={setRerank} />
              </label>
            </div>
          </div>

          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button
              size="sm"
              variant="primary"
              disabled={nameInvalid || evalSets.length === 0 || run.pending}
              onClick={() => run.run()}
            >
              <FlaskConical />
              {run.pending ? "Grading…" : "Run"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
