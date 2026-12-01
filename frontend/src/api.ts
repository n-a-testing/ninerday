export function todayET() {
  return new Intl.DateTimeFormat("en-CA", {timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
}

export const topics = [
  "technology",
  "arts",
  "sports",
  "wellness",
  "career",
  "community",
  "academic",
  "culture",
] as const;
export type Topic = (typeof topics)[number];
export type CampusEvent = {
  event_id: string;
  title: string;
  start_at: string;
  location: string | null;
  url: string | null;
  description?:string;
  image_url?: string | null;
  topics: string[];
  score?: number;
  source?: string;
  match_reason?: string | null;
};
export type Filters = {
  interests: Topic[];
  free_text: string;
  date: string;
  through:string;
  limit: number;
  free_food_only:boolean;
};
export const initial: Filters = {
  interests: [],
  free_text: "",
  date: "",
  through:"",
  limit: 10,
  free_food_only:false,
};
const eastern = "America/New_York";
export const formatET = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: eastern }).format(
    new Date(value),
  );

// At 05:00 UTC New York is either 00:00 or 01:00, including transition days.
export function midnightET(date: string) {
  const anchor = date + "T05:00:00.000Z";
  const hour = Number(formatET(anchor, { hour: "2-digit", hourCycle: "h23" }));
  return new Date(Date.parse(anchor) - hour * 3600000).toISOString();
}
export async function recommend(
  filters: Filters, ids: string[], signal: AbortSignal, source?:string,
  view:"discover"|"browse"|"search"="discover", seen:string[]=[]
): Promise<{events: CampusEvent[], mode: "model" | "calendar", sources: Record<string,string>, more:boolean, model?:string}> {
  let until:string|undefined;
  if(filters.through){
    const next=new Date(filters.through+"T12:00:00Z");next.setUTCDate(next.getUTCDate()+1);
    until=midnightET(next.toISOString().slice(0,10));
  }
  const res = await fetch("/api/live/recommendations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      source, view, until, seen_ids:seen, free_food_only:filters.free_food_only,
      interests: filters.interests,
      free_text: filters.free_text,
      as_of: new Date(Math.max(Date.now(), filters.date?Date.parse(midnightET(filters.date)):0)).toISOString(),
      limit: filters.limit,
      saved_ids: ids,
    }),
  });
  if (res.status === 422)
    throw new Error("Check your date, result count, and saved events.");
  if ([404, 502, 503, 504].includes(res.status))
    throw new Error("The event service is temporarily unavailable.");
  if (!res.ok)
    throw new Error("The event service could not complete this search.");
  const body = await res.json();
  if (!Array.isArray(body.results))
    throw new Error("The event service returned an unreadable response.");
  return {events:body.results, model:typeof body.model==="string"?body.model:undefined, more:body.has_more===true, mode:body.mode === "model" ? "model" : "calendar", sources:body.sources || {}};
}

export const storageKey = "charlotte-event-guide.saved.v1";
export function readSaved(): CampusEvent[] {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (e) =>
          typeof e?.event_id === "string" &&
          typeof e.title === "string" &&
          Number.isFinite(Date.parse(e.start_at)) &&
          Array.isArray(e.topics),
      )
      .slice(0, 50);
  } catch {
    return [];
  }
}
