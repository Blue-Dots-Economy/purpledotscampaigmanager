import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from "recharts";
import { Panel } from "@/components/Panel";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { fetchNorthStar } from "@/lib/north-star.functions";

const tooltipStyle = {
  contentStyle: {
    background: "var(--color-card)",
    border: "1px solid var(--color-border)",
    borderRadius: 8,
    fontSize: 12,
  },
} as const;

export interface NorthStarTrendPoint {
  label?: string;
  day?: string;
  date?: string;
  type?: string;
  language?: string;
  answered: number;
  high_intent: number;
  converted: number;
}

const SERIES = [
  { key: "pickup_to_app", name: "Pickup → Connection", color: "var(--color-chart-1)" },
  { key: "highintent_to_app", name: "High-Intent → Connection", color: "var(--color-chart-2)" },
  { key: "pickup_to_highintent", name: "Pickup → High-Intent", color: "var(--color-chart-3)" },
] as const;

const WINDOWS = [
  { count: 1, label: "Last 1" },
  { count: 3, label: "Last 3" },
  { count: 5, label: "Last 5" },
  { count: 10, label: "Last 10" },
] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pct = (n: number, d: number) => (d > 0 ? Number(((n / d) * 100).toFixed(1)) : 0);

/** "2026-08-19 Basti 5" → "19 Aug". Every run is on the axis; only the tick text is short. */
const shortTick = (label: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(label);
  if (!m) return label;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]}`;
};

interface Run {
  id: string;
  date: string;
  label: string;
  answered: number;
  high_intent: number;
  converted: number;
  pickup_to_app: number;
  highintent_to_app: number;
  pickup_to_highintent: number;
}

export function NorthStarTrend({
  program,
  campaigns,
}: {
  program: string;
  campaigns: NorthStarTrendPoint[];
}) {
  const fetchFn = useServerFn(fetchNorthStar);
  const { data: config } = useQuery({
    queryKey: ["north-star", program],
    queryFn: () => fetchFn({ data: { program } }),
    staleTime: 5 * 60_000,
  });

  // null means every campaign in range — the date-ordered comparison, which is
  // what the chart opens on. A Set means the user has picked runs to compare.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  // One point per campaign run: a campaign is a distinct (date x type x language) run.
  const allRuns = useMemo<Run[]>(() => {
    const m = new Map<
      string,
      { date: string; label: string; answered: number; high_intent: number; converted: number }
    >();
    for (const p of campaigns ?? []) {
      const date = p.date || p.day || "";
      const bits = [p.type, p.language].filter(Boolean).join(" · ");
      const key = `${date}|${bits}`;
      const cur =
        m.get(key) ??
        { date, label: bits ? `${date} ${bits}` : date || p.label || "—", answered: 0, high_intent: 0, converted: 0 };
      cur.answered += p.answered ?? 0;
      cur.high_intent += p.high_intent ?? 0;
      cur.converted += p.converted ?? 0;
      m.set(key, cur);
    }
    return [...m.entries()]
      .sort((a, b) => a[1].date.localeCompare(b[1].date))
      .map(([id, c]) => ({
        id,
        date: c.date,
        label: c.label,
        answered: c.answered,
        high_intent: c.high_intent,
        converted: c.converted,
        pickup_to_app: pct(c.converted, c.answered),
        highintent_to_app: pct(c.converted, c.high_intent),
        pickup_to_highintent: pct(c.high_intent, c.answered),
      }));
  }, [campaigns]);

  const data = useMemo(
    () => (picked === null ? allRuns : allRuns.filter((r) => picked.has(r.id))),
    [allRuns, picked],
  );

  const targets = new Map((config ?? []).map((r) => [r.key, r.threshold]));

  // Pooled (weighted) rate: sum(numerators) / sum(denominators) over the window.
  // Runs with a zero denominator contribute nothing instead of entering as a hard 0%.
  const pooled = (
    rows: Run[],
    key: (typeof SERIES)[number]["key"],
  ) => {
    let num = 0;
    let den = 0;
    for (const r of rows) {
      if (key === "pickup_to_app") {
        num += r.converted;
        den += r.answered;
      } else if (key === "highintent_to_app") {
        num += r.converted;
        den += r.high_intent;
      } else {
        num += r.high_intent;
        den += r.answered;
      }
    }
    return {
      rate: den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0,
      num,
      den,
      runs: rows.length,
      parts: rows.map((r) => {
        const n =
          key === "pickup_to_highintent" ? r.high_intent : r.converted;
        const d =
          key === "highintent_to_app" ? r.high_intent : r.answered;
        return `${r.label}: ${n}/${d}`;
      }),
    };
  };

  const averages = useMemo(() => {
    const out: Record<string, ReturnType<typeof pooled>> = {};
    for (const s of SERIES) out[s.key] = pooled(data, s.key);
    return out;
  }, [data]);

  const rolling = useMemo(() => {
    const out: Record<string, Record<string, ReturnType<typeof pooled>>> = {};
    for (const s of SERIES) {
      out[s.key] = {};
      for (const w of WINDOWS) out[s.key][w.label] = pooled(data.slice(-w.count), s.key);
    }
    return out;

  }, [data]);

  if (allRuns.length === 0) return null;

  const toggle = (id: string) => {
    setPicked((cur) => {
      const next = new Set(cur ?? allRuns.map((r) => r.id));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      // Back to every campaign rather than leaving an equivalent-but-frozen set.
      return next.size === allRuns.length ? null : next;
    });
  };

  const pickerLabel =
    picked === null
      ? `All ${allRuns.length} campaigns`
      : `${picked.size} of ${allRuns.length} campaigns`;

  return (
    <Panel
      title="North Star performance over time"
      description="Per-campaign conversion rates against shared targets"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="text-xs"
              aria-label="Choose which campaigns to compare"
            >
              {pickerLabel}
              <ChevronDown className="ml-1.5 h-3.5 w-3.5 opacity-60" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[22rem] p-0" align="start">
            <Command>
              <CommandInput placeholder="Find a campaign…" className="text-xs" />
              <CommandList className="max-h-72">
                <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                  No campaign by that name.
                </CommandEmpty>
                {allRuns.map((r) => {
                  const on = picked === null || picked.has(r.id);
                  return (
                    <CommandItem
                      key={r.id}
                      value={r.label}
                      onSelect={() => toggle(r.id)}
                      className="text-xs"
                    >
                      <Check className={cn("mr-2 h-3.5 w-3.5", on ? "opacity-100" : "opacity-0")} />
                      <span className="truncate">{r.label}</span>
                      <span className="ml-auto pl-2 tabular-nums text-[10px] text-muted-foreground">
                        {r.answered.toLocaleString("en-IN")} answered
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        {picked !== null && (
          <Button variant="ghost" size="sm" className="text-xs" onClick={() => setPicked(null)}>
            Compare all
          </Button>
        )}
      </div>

      {data.length === 0 ? (
        <div className="flex h-72 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border">
          <p className="text-sm text-muted-foreground">No campaigns chosen.</p>
          <Button variant="outline" size="sm" className="text-xs" onClick={() => setPicked(null)}>
            Compare all {allRuns.length}
          </Button>
        </div>
      ) : (
        <div className="h-72">
          <ResponsiveContainer>
            <LineChart data={data} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11 }}
                stroke="var(--color-muted-foreground)"
                tickFormatter={shortTick}
                interval="preserveStartEnd"
                minTickGap={20}
              />
              <YAxis
                tick={{ fontSize: 11 }}
                stroke="var(--color-muted-foreground)"
                tickFormatter={(v) => `${v}%`}
              />
              <Tooltip {...tooltipStyle} formatter={(v: number) => `${v}%`} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {SERIES.map((s) => {
                const t = targets.get(s.key);
                return t == null ? null : (
                  <ReferenceLine
                    key={`t-${s.key}`}
                    y={t}
                    stroke={s.color}
                    strokeDasharray="4 4"
                    strokeOpacity={0.5}
                  />
                );
              })}
              {SERIES.map((s) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.name}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={data.length <= 24}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {SERIES.map((s) => {
          const t = targets.get(s.key);
          return (
            <div key={`avg-${s.key}`} className="rounded-md border border-border px-3 py-2">
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                <span className="truncate">{s.name}</span>
              </div>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span
                  className="text-lg font-semibold tabular-nums"
                  title={`${averages[s.key].num} / ${averages[s.key].den}`}
                >
                  {averages[s.key].rate.toFixed(1)}%
                </span>
                <span className="text-[11px] text-muted-foreground">
                  pooled {averages[s.key].num}/{averages[s.key].den} · {data.length}{" "}
                  {data.length === 1 ? "campaign" : "campaigns"}
                  {t == null ? "" : ` · target ${t}%`}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                {WINDOWS.map((w) => {
                  const r = rolling[s.key][w.label];
                  return (
                    <span key={w.label} title={r.parts.join("\n") || "no runs"}>
                      {w.label}:{" "}
                      <span className="font-medium text-foreground">{r.rate.toFixed(1)}%</span>
                      <span className="text-[10px]">
                        {" "}
                        ({r.num}/{r.den})
                      </span>
                    </span>
                  );
                })}
              </div>

            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        {picked === null
          ? `Every campaign in range, oldest to newest — ${allRuns.length} of them.`
          : `Comparing the ${data.length} ${data.length === 1 ? "campaign" : "campaigns"} you picked, out of ${allRuns.length} in range.`}{" "}
        Rates are pooled across them — total numerator ÷ total denominator — so runs with no calls
        don't drag the number to 0%. Last 1/3/5/10 use the most recent runs of whatever is on the
        chart (or fewer if there are fewer). A campaign is one date × type × language run. Dashed
        lines show the shared target for each metric (set them in North Star Metrics).
      </p>
    </Panel>
  );
}
