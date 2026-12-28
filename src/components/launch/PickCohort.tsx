import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown, Loader2 } from "lucide-react";
import { Panel } from "@/components/Panel";
import { MetricCard } from "@/components/metrics/MetricCard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchCohortOptions, fetchCohortPreview } from "@/lib/cohort.functions";
import { buildCohortFilter, districtsForStates, districtsAfterStateChange, type CohortUiState, type CohortArrayKey, type LockedCohort } from "@/lib/cohort-live";

// State first, then District: a district is only meaningful once its state is known, and the pair
// stays on one row at every width. Asked for by ALIMCO in the 8 Dec session (01:25:07).
const selectors = [
  ["states", "State"], ["districts", "District"], ["orgs", "Organisation"], ["lifecycle", "Profile status"],
] as const;
const fmt = (n: number) => n.toLocaleString("en-IN");

export function PickCohort({ state, onChange, locked, onUse }: {
  state: CohortUiState; onChange: (state: CohortUiState) => void; locked: LockedCohort | null; onUse: (cohort: LockedCohort) => void;
}) {
  const optionsFn = useServerFn(fetchCohortOptions);
  const previewFn = useServerFn(fetchCohortPreview);
  const options = useQuery({ queryKey: ["launch-cohort-options"], queryFn: () => optionsFn(), staleTime: 15_000, retry: false });
  const parsed = useMemo(() => {
    try { return { filter: buildCohortFilter(state), error: null }; }
    catch (error) { return { filter: null, error: error instanceof Error ? error.message : "Invalid filters." }; }
  }, [state]);
  const key = parsed.filter ? JSON.stringify(parsed.filter) : null;
  const [debouncedKey, setDebouncedKey] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedKey(key), 400);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({
    queryKey: ["launch-cohort-preview", debouncedKey],
    queryFn: () => previewFn({ data: JSON.parse(debouncedKey ?? "{}") }),
    enabled: !!options.data && debouncedKey !== null && key === debouncedKey,
    staleTime: 15_000, retry: false,
  });
  const waiting = key !== debouncedKey || preview.isFetching;
  const ready = !!parsed.filter && !!preview.data && !waiting && !preview.isError && !!options.data;
  const allDistricts = options.data?.districts ?? [];
  const selectedStates = state.states ?? [];
  const set = (key: CohortArrayKey | "needs_only", value: string[] | boolean) => onChange({ ...state, [key]: value });

  return (
    <Panel title="Step 2 · Pick a cohort" description="Choose people from the live database — the DPG places the calls"
      action={preview.data && waiting ? <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Updating…</span> : undefined}>
      {options.isPending && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading filters…</p>}
      {options.isError && <div role="alert" className="space-y-2 text-sm text-destructive"><p>Cohort filters could not be loaded.</p><Button variant="outline" onClick={() => options.refetch()}>Retry</Button></div>}
      {options.data && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {selectors.map(([key, label]) => key === "districts"
            ? (() => {
              const districts = districtsForStates(allDistricts, selectedStates);
              // A district name is only unique within its state, so say when the list spans every state.
              const hint = selectedStates.length ? undefined : `All ${districts.length} districts — pick a state to narrow.`;
              return <MultiSelect key={key} label={label} values={districts} selected={state.districts ?? []} onChange={values => set(key, values)} hint={hint} />;
            })()
            : <MultiSelect key={key} label={label} values={options.data[key]} selected={state[key] ?? []} onChange={values => key === "states"
              ? onChange({ ...state, states: values, districts: districtsAfterStateChange(allDistricts, selectedStates, values, state.districts ?? []) })
              : set(key, values)} />)}
        </div>
        {parsed.error && <p role="alert" className="mt-3 text-sm text-destructive">{parsed.error}</p>}
        {/* The result band. The count is the thing being decided on, so it leads; the toggle anchors
            the left of the row so the button is not adrift in empty space. Aryan picked this on 28 Dec. */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-brand-soft px-4 py-3">
          <div className="min-w-0">
            {preview.isError
              ? <p className="text-sm text-destructive">Cohort preview could not be loaded.</p>
              : (waiting || !preview.data)
                ? <p className="inline-flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Counting people…</p>
                : <>
                    <p className="flex items-baseline gap-1.5 text-2xl font-medium leading-tight">
                      <Odometer value={preview.data.total} />
                      <span className="text-base font-normal">people matched</span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {fmt(preview.data.never_called)} never called · {fmt(preview.data.called_before)} called before
                    </p>
                  </>}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-4">
            <span className="flex items-center gap-2">
              <Switch id="cohort-needs-only" checked={state.needs_only ?? false} onCheckedChange={value => set("needs_only", value)} />
              <Label htmlFor="cohort-needs-only" className="text-sm text-muted-foreground">Recorded need only</Label>
            </span>
            {locked
              ? <p role="status" className="inline-flex items-center gap-2 rounded-md border border-brand/40 px-4 py-2 text-sm font-medium motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-300"><Check className="h-4 w-4" /> Cohort selected</p>
              : <Button
                  className="group relative gap-2.5 bg-brand text-brand-foreground transition-[box-shadow,transform] duration-300 ease-out hover:bg-brand hover:shadow-[0_0_0_4px_oklch(0.53_0.24_292_/_20%)] active:scale-[0.978] disabled:shadow-none motion-reduce:transition-none motion-reduce:active:scale-100 dark:hover:shadow-[0_0_0_4px_oklch(0.7_0.18_292_/_20%)]"
                  disabled={!ready || !preview.data?.total}
                  onClick={() => {
                    if (!ready || !parsed.filter || !preview.data) return;
                    onUse({ filter: parsed.filter, total: preview.data.total });
                  }}>
                  Use this cohort
                  {/* One arrow leaves to the right while its twin arrives from the left. */}
                  <span className="relative h-4 w-4 overflow-hidden" aria-hidden="true">
                    <ArrowRight className="absolute inset-0 h-4 w-4 transition-transform duration-[450ms] ease-out group-hover:translate-x-[140%] motion-reduce:transition-none motion-reduce:group-hover:translate-x-0" />
                    <ArrowRight className="absolute inset-0 h-4 w-4 -translate-x-[140%] transition-transform duration-[450ms] ease-out group-hover:translate-x-0 motion-reduce:hidden" />
                  </span>
                  {/* Fires once each time a new count lands: "this is ready now", not decoration. */}
                  {ready && !!preview.data?.total && <span key={preview.data.total} aria-hidden="true" className="pd-ring pointer-events-none absolute inset-0 rounded-md border-2 border-brand" />}
                </Button>}
          </div>
        </div>
        <div className="mt-6 border-t border-border pt-4" aria-live="polite" aria-busy={waiting}>
          {preview.isPending && !parsed.error && <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Counting people…</p>}
          {preview.isError && <div role="alert" className="space-y-2 text-sm text-destructive"><p>Cohort preview could not be loaded.</p><Button variant="outline" onClick={() => preview.refetch()}>Retry</Button></div>}
          {preview.data && <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <MetricCard label="People matched" value={preview.data.total} sub={`${fmt(preview.data.with_needs)} have a recorded need`} />
              <MetricCard label="Never called" value={preview.data.never_called} sub="no call history" />
              <MetricCard label="Called before" value={preview.data.called_before} sub="would be re-contacted" />
              <MetricCard label="Known location" value={preview.data.located_total} sub={`${preview.data.total ? Math.round((preview.data.located_total / preview.data.total) * 100) : 0}% of the cohort`} />
            </div>
            {/* Most people never need the rows; they want the count and the button. Closed by
                default, and the trigger still carries the numbers. Asked for by Aryan, 28 Dec 2026. */}
            <Collapsible className="mt-5">
              <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
                <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform duration-300 ease-out group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
                Sample rows
                <span className="ml-auto text-xs font-normal text-muted-foreground">{preview.data.sample.length} of {fmt(preview.data.total)}</span>
              </CollapsibleTrigger>
              <CollapsibleContent className="pd-collapse overflow-hidden">
            <div className="mt-3 overflow-x-auto"><Table>
              <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40">{["Item ID", "Organisation", "State", "District", "Band", "Calls made", "Completion", "Last call date", "Categories"].map(label => <TableHead key={label} className="whitespace-nowrap text-xs uppercase tracking-wider">{label}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{preview.data.sample.map(row => <TableRow key={row.item_id}>
                <TableCell className="whitespace-nowrap font-mono text-xs">{row.item_id}</TableCell>
                <TableCell className="min-w-40">{row.org_name ?? "—"}</TableCell><TableCell>{row.state ?? "—"}</TableCell><TableCell>{row.district ?? "—"}</TableCell><TableCell>{row.band ?? "—"}</TableCell><TableCell className="tabular-nums">{row.calls_made}</TableCell><TableCell className="tabular-nums">{row.completion ?? "—"}</TableCell><TableCell className="whitespace-nowrap">{row.last_call_date ?? "—"}</TableCell><TableCell className="min-w-40">{row.categories.join(", ") || "—"}</TableCell>
              </TableRow>)}{preview.data.sample.length === 0 && <TableRow><TableCell colSpan={9} className="text-muted-foreground">No people match these filters.</TableCell></TableRow>}</TableBody>
            </Table></div>
              </CollapsibleContent>
            </Collapsible>
          </>}
        </div>
      </>}
    </Panel>
  );
}

const DIGITS = ["0","1","2","3","4","5","6","7","8","9"];

/**
 * Each digit is a 10-high strip translated to the one it should show, so a changed count rolls
 * instead of repainting. Transform only — nothing here triggers layout. The strip is hidden from
 * screen readers, which get the plain number alongside it.
 */
function Odometer({ value }: { value: number }) {
  const chars = value.toLocaleString("en-IN").split("");
  return (
    <span className="inline-flex tabular-nums">
      <span className="sr-only">{value.toLocaleString("en-IN")}</span>
      <span aria-hidden="true" className="inline-flex">
        {chars.map((ch, i) => DIGITS.includes(ch)
          ? <span key={i} className="inline-block h-[1.15em] overflow-hidden leading-[1.15em]">
              <span className="block transition-transform duration-500 ease-out motion-reduce:transition-none"
                style={{ transform: `translateY(-${DIGITS.indexOf(ch) * 1.15}em)` }}>
                {DIGITS.map(d => <span key={d} className="block h-[1.15em] leading-[1.15em]">{d}</span>)}
              </span>
            </span>
          : <span key={i} className="inline-block">{ch}</span>)}
      </span>
    </span>
  );
}

function MultiSelect({ label, values, selected, onChange, hint }: { label: string; values: string[]; selected: string[]; onChange: (values: string[]) => void; hint?: string }) {
  const [search, setSearch] = useState("");
  const visible = values.filter(value => value.toLowerCase().includes(search.toLowerCase()));
  return <div className="min-w-0 space-y-1.5">
    <Label className="text-xs">{label}</Label>
    <Popover><PopoverTrigger asChild><Button variant="outline" aria-label={label} className="w-full justify-between gap-2"><span className="truncate">{selected.length ? selected.join(", ") : "All"}</span><ChevronDown className="h-4 w-4 shrink-0" /></Button></PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] space-y-3">
        <Input aria-label={`Search ${label}`} placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="max-h-64 space-y-3 overflow-y-auto">{visible.map(value => <Label key={value} className="flex cursor-pointer items-start gap-2 text-sm"><Checkbox checked={selected.includes(value)} onCheckedChange={checked => onChange(checked === true ? [...selected, value] : selected.filter(s => s !== value))} /><span className="min-w-0 break-words">{value}</span></Label>)}{!visible.length && <p className="text-xs text-muted-foreground">No matching values.</p>}</div>
        {!!selected.length && <Button variant="ghost" size="sm" onClick={() => onChange([])}>Clear selection</Button>}
      </PopoverContent>
    </Popover>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </div>;
}